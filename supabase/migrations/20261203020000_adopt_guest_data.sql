-- Guests are Supabase anonymous users. When a guest signs up or signs in, everything they made moves
-- into the full account in one transaction, then the server deletes the guest (src/server/guest.ts).
-- Only the service role can call this, and only from a guest into a full account. It returns false when
-- the guest is already gone (moved by a request that got there first), so calling it twice is harmless.
create function private.adopt_guest(p_guest uuid, p_user uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if p_guest is null or p_user is null or p_guest = p_user then raise exception 'Invalid adoption'; end if;
  if not exists(select 1 from auth.users where id = p_user and not is_anonymous) then raise exception 'Target is not a full account'; end if;
  perform pg_advisory_xact_lock(hashtextextended('adopt-guest:' || p_guest::text, 0));
  if not exists(select 1 from auth.users where id = p_guest) then return false; end if;
  if not exists(select 1 from auth.users where id = p_guest and is_anonymous) then raise exception 'Source is not a guest'; end if;

  -- Tastes: the most recently saved answers win, so a quiz the guest just took isn't thrown away,
  -- and an account without a finished profile always takes the guest's.
  insert into public.taste_profiles(user_id, profile, answers, updated_at)
    select p_user, profile, answers, updated_at from public.taste_profiles where user_id = p_guest
  on conflict (user_id) do update set profile = excluded.profile, answers = excluded.answers, updated_at = excluded.updated_at
    where excluded.profile is not null and (public.taste_profiles.profile is null or public.taste_profiles.updated_at < excluded.updated_at);

  -- A home address the account already saved stays; otherwise the guest's comes along.
  insert into public.location_preferences(user_id, home_address)
    select p_user, home_address from public.location_preferences where user_id = p_guest
  on conflict (user_id) do nothing;

  insert into public.saved_places(user_id, place_id, created_at)
    select p_user, place_id, created_at from public.saved_places where user_id = p_guest
  on conflict do nothing;

  insert into public.restaurant_feedback(user_id, place_id, sentiment, reason, note, updated_at)
    select p_user, place_id, sentiment, reason, note, updated_at from public.restaurant_feedback where user_id = p_guest
  on conflict (user_id, place_id) do update set sentiment = excluded.sentiment, reason = excluded.reason, note = excluded.note, updated_at = excluded.updated_at
    where public.restaurant_feedback.updated_at < excluded.updated_at;

  -- Saved search lists keep their ids, so links, meal check-ins and running searches still point at them.
  update public.search_conversations set user_id = p_user where user_id = p_guest;

  insert into public.meal_checkins(user_id, place_id, search_id, chosen_at, answered_at)
    select p_user, place_id, search_id, chosen_at, answered_at from public.meal_checkins where user_id = p_guest
  on conflict (user_id) do update set place_id = excluded.place_id, search_id = excluded.search_id, chosen_at = excluded.chosen_at, answered_at = excluded.answered_at
    where public.meal_checkins.chosen_at < excluded.chosen_at;

  -- Searches still running for the guest keep reporting progress to the account, and they count
  -- toward the account's daily search limit like any other search.
  insert into private.job_subscribers(job_id, user_id, created_at)
    select job_id, p_user, created_at from private.job_subscribers where user_id = p_guest
  on conflict do nothing;
  return true;
end;$$;
revoke execute on function private.adopt_guest(uuid, uuid) from public, anon, authenticated;
grant execute on function private.adopt_guest(uuid, uuid) to service_role;
create function public.adopt_guest(p_guest uuid, p_user uuid) returns boolean
language sql security invoker set search_path='' as $$select private.adopt_guest(p_guest, p_user);$$;
revoke execute on function public.adopt_guest(uuid, uuid) from public, anon, authenticated;
grant execute on function public.adopt_guest(uuid, uuid) to service_role;
