-- Review analysis that fails during a search no longer fails (and re-pays for) the whole restaurant three
-- times. The worker records the failure here with the exact reason and moves on; a background retry later
-- re-reads the same stored reviews through Anthropic's batch API at half price, without a new scrape.

create table private.review_analysis_retries (
  place_id text primary key references public.restaurants(id) on delete cascade,
  status text not null default 'waiting' check (status in ('waiting','batched','gave_up','done')),
  attempts int not null default 1 check (attempts >= 0),
  review_ids text[] not null default '{}' check (cardinality(review_ids) <= 40),
  source_hash text,
  reason text,
  batch_id text,
  updated_at timestamptz not null default now()
);
create index review_analysis_retries_waiting_idx on private.review_analysis_retries(updated_at) where status = 'waiting';

create table private.analysis_batches (
  id text primary key check (length(id) between 1 and 200),
  reservation_id uuid not null references private.usage_ledger(id),
  model text not null,
  places jsonb not null,
  status text not null default 'running' check (status in ('running','ended')),
  created_at timestamptz not null default now(),
  ended_at timestamptz
);
create unique index analysis_batches_one_running on private.analysis_batches((true)) where status = 'running';
alter table private.review_analysis_retries enable row level security;
alter table private.analysis_batches enable row level security;
revoke all on private.review_analysis_retries, private.analysis_batches from public, anon, authenticated;

-- Private detail for job-level failures. job_public never exposes it.
alter table private.refresh_jobs add column error_detail text;

-- One failure, with what the provider or validator said. Three failed attempts in total and we stop.
create function private.record_analysis_failure(p_place_id text, p_review_ids text[], p_source_hash text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_place_id is null or cardinality(p_review_ids) > 40 then raise exception 'Invalid analysis failure'; end if;
  insert into private.review_analysis_retries(place_id, review_ids, source_hash, reason)
    values (p_place_id, coalesce(p_review_ids, '{}'), p_source_hash, left(p_reason, 300))
  on conflict (place_id) do update set
    attempts = case when private.review_analysis_retries.status = 'done' then 1 else private.review_analysis_retries.attempts + 1 end,
    status = case when private.review_analysis_retries.status <> 'done' and private.review_analysis_retries.attempts + 1 >= 3 then 'gave_up' else 'waiting' end,
    -- A finished row starts over with what this failure reported; an open one keeps what it already knew.
    review_ids = case when private.review_analysis_retries.status = 'done' or cardinality(excluded.review_ids) > 0 then excluded.review_ids else private.review_analysis_retries.review_ids end,
    source_hash = case when private.review_analysis_retries.status = 'done' then excluded.source_hash else coalesce(excluded.source_hash, private.review_analysis_retries.source_hash) end,
    reason = excluded.reason, batch_id = null, updated_at = now();
end;$$;

-- Up to p_limit restaurants waiting at least five minutes, with their stored reviews. Restaurants whose
-- reviews have aged out of storage are given up on rather than re-scraped.
create function private.analysis_retry_candidates(p_limit int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  update private.review_analysis_retries r set status = 'gave_up', reason = 'Stored reviews are gone; the next search will analyze this restaurant again.', updated_at = now()
  where r.status = 'waiting' and not exists (select 1 from private.review_evidence e where e.place_id = r.place_id);
  select coalesce(jsonb_agg(jsonb_build_object('placeId', c.place_id, 'sourceHash', c.source_hash, 'attempts', c.attempts, 'reviews', c.reviews)), '[]') into result
  from (
    select r.place_id, r.source_hash, r.attempts,
      (select coalesce(jsonb_agg(e.record order by e.created_at desc, e.review_id), '[]') from (
        select * from private.review_evidence e
        where e.place_id = r.place_id and (cardinality(r.review_ids) = 0 or e.review_id = any(r.review_ids))
        order by e.created_at desc, e.review_id limit 40) e) as reviews
    from private.review_analysis_retries r
    where r.status = 'waiting' and r.updated_at < now() - interval '5 minutes'
    order by r.updated_at limit least(greatest(p_limit, 1), 20)
  ) c;
  return result;
end;$$;

-- Clears a retry that no longer needs doing (the restaurant was analyzed some other way).
create function private.clear_analysis_retry(p_place_id text) returns void language sql security definer set search_path = '' as $$
  update private.review_analysis_retries set status = 'done', batch_id = null, reason = null, updated_at = now() where place_id = p_place_id;$$;

create function private.start_analysis_batch(p_id text, p_reservation_id uuid, p_model text, p_places jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.analysis_batches(id, reservation_id, model, places) values (p_id, p_reservation_id, p_model, p_places);
  update private.review_analysis_retries set status = 'batched', batch_id = p_id, updated_at = now()
  where place_id in (select jsonb_array_elements(p_places)->>'placeId');
end;$$;

create function private.running_analysis_batch() returns jsonb language sql stable security definer set search_path = '' as $$
  select to_jsonb(b) from private.analysis_batches b where status = 'running' order by created_at limit 1;$$;

-- p_outcomes: [{placeId, ok, reason}]. Successes are done; failures go back to waiting, or give up at three.
create function private.finish_analysis_batch(p_id text, p_outcomes jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare o jsonb;
begin
  update private.analysis_batches set status = 'ended', ended_at = now() where id = p_id and status = 'running';
  for o in select * from jsonb_array_elements(p_outcomes) loop
    if (o->>'ok')::boolean then
      update private.review_analysis_retries set status = 'done', batch_id = null, reason = null, updated_at = now() where place_id = o->>'placeId';
    else
      update private.review_analysis_retries set attempts = attempts + 1,
        status = case when attempts + 1 >= 3 then 'gave_up' else 'waiting' end,
        reason = left(o->>'reason', 300), batch_id = null, updated_at = now()
      where place_id = o->>'placeId';
    end if;
  end loop;
end;$$;

-- Model reservations whose outcome was never reported (the worker stopped mid-call) are settled at the
-- most a restaurant's review analysis can cost on Claude Haiku 5.5 (the $0.10 reservations), instead of
-- holding the placeholder forever: eight requests, each at most its byte size in input tokens (about 45 KB
-- with three-byte East Asian characters) plus 6144 output tokens, comes to under $0.07. Reservations for
-- pricier models settle at their full reservation.
create function private.settle_stale_model_reservations() returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform pg_advisory_xact_lock(hashtextextended('budget:anthropic', 0));
  update private.usage_ledger l set actual_usd = case when l.reserved_usd <= 0.10 then least(l.reserved_usd, 0.07) else l.reserved_usd end, settled_at = now()
  where l.provider = 'anthropic' and l.settled_at is null and l.operation like 'extract:%' and l.created_at < now() - interval '2 hours';
  get diagnostics n = row_count;
  return n;
end;$$;

-- Job-level failures keep their public message generic and store the reason privately.
drop function public.record_refresh_error(uuid, text);
drop function private.record_refresh_error(uuid, text);
create function private.record_refresh_error(p_id uuid, p_code text, p_detail text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_code <> all(array['MODEL_INVALID_RESPONSE','PROVIDER','DATABASE','UNKNOWN']) then raise exception 'Invalid processing error code'; end if;
  update private.refresh_jobs set error = 'Refresh processing failed (' || p_code || ')', error_detail = left(p_detail, 300), updated_at = now() where id = p_id;
end;$$;

create function public.record_refresh_error(p_id uuid, p_code text, p_detail text default null) returns void language sql security invoker set search_path = '' as $$select private.record_refresh_error(p_id, p_code, p_detail);$$;
create function public.record_analysis_failure(p_place_id text, p_review_ids text[], p_source_hash text, p_reason text) returns void language sql security invoker set search_path = '' as $$select private.record_analysis_failure(p_place_id, p_review_ids, p_source_hash, p_reason);$$;
create function public.analysis_retry_candidates(p_limit int) returns jsonb language sql security invoker set search_path = '' as $$select private.analysis_retry_candidates(p_limit);$$;
create function public.clear_analysis_retry(p_place_id text) returns void language sql security invoker set search_path = '' as $$select private.clear_analysis_retry(p_place_id);$$;
create function public.start_analysis_batch(p_id text, p_reservation_id uuid, p_model text, p_places jsonb) returns void language sql security invoker set search_path = '' as $$select private.start_analysis_batch(p_id, p_reservation_id, p_model, p_places);$$;
create function public.running_analysis_batch() returns jsonb language sql security invoker set search_path = '' as $$select private.running_analysis_batch();$$;
create function public.finish_analysis_batch(p_id text, p_outcomes jsonb) returns void language sql security invoker set search_path = '' as $$select private.finish_analysis_batch(p_id, p_outcomes);$$;
create function public.settle_stale_model_reservations() returns int language sql security invoker set search_path = '' as $$select private.settle_stale_model_reservations();$$;

revoke execute on function
  private.record_refresh_error(uuid, text, text), public.record_refresh_error(uuid, text, text),
  private.record_analysis_failure(text, text[], text, text), public.record_analysis_failure(text, text[], text, text),
  private.analysis_retry_candidates(int), public.analysis_retry_candidates(int),
  private.clear_analysis_retry(text), public.clear_analysis_retry(text),
  private.start_analysis_batch(text, uuid, text, jsonb), public.start_analysis_batch(text, uuid, text, jsonb),
  private.running_analysis_batch(), public.running_analysis_batch(),
  private.finish_analysis_batch(text, jsonb), public.finish_analysis_batch(text, jsonb),
  private.settle_stale_model_reservations(), public.settle_stale_model_reservations()
from public, anon, authenticated;
grant execute on function
  private.record_refresh_error(uuid, text, text), public.record_refresh_error(uuid, text, text),
  private.record_analysis_failure(text, text[], text, text), public.record_analysis_failure(text, text[], text, text),
  private.analysis_retry_candidates(int), public.analysis_retry_candidates(int),
  private.clear_analysis_retry(text), public.clear_analysis_retry(text),
  private.start_analysis_batch(text, uuid, text, jsonb), public.start_analysis_batch(text, uuid, text, jsonb),
  private.running_analysis_batch(), public.running_analysis_batch(),
  private.finish_analysis_batch(text, jsonb), public.finish_analysis_batch(text, jsonb),
  private.settle_stale_model_reservations(), public.settle_stale_model_reservations()
to service_role;
grant select, insert, update, delete on private.review_analysis_retries, private.analysis_batches to service_role;

-- Settle the placeholders already stuck from earlier failures.
select private.settle_stale_model_reservations();
