-- The worker also tends background review retries, so wake it when one is due or a batch is still
-- running, not only while a search job is active.
create or replace function private.dispatch_refresh_worker() returns bigint language plpgsql security definer set search_path='' as $$
declare config jsonb; endpoint text; request_id bigint;
begin
  config:=private.get_worker_secrets();
  if coalesce(config->>'SUPABASE_URL','')='' or coalesce(config->>'WORKER_SECRET','')='' then return null; end if;
  if not exists(select 1 from private.refresh_jobs where status in ('queued','starting','running','ingesting'))
    and not exists(select 1 from private.analysis_batches where status='running')
    and not exists(select 1 from private.review_analysis_retries where status='waiting' and updated_at < now() - interval '5 minutes')
  then return null; end if;
  endpoint:=rtrim(config->>'SUPABASE_URL','/')||'/functions/v1/refresh-worker';
  select net.http_post(url:=endpoint,headers:=jsonb_build_object('Content-Type','application/json','x-worker-secret',config->>'WORKER_SECRET'),body:='{}'::jsonb,timeout_milliseconds:=10000) into request_id;
  return request_id;
end;$$;
revoke execute on function private.dispatch_refresh_worker() from public,anon,authenticated;
grant execute on function private.dispatch_refresh_worker() to service_role;
