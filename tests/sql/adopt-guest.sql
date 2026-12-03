-- Synthetic accounts only. All changes roll back. Run in the Supabase SQL editor or with psql.
begin;
insert into auth.users(id,email,is_anonymous) values
('ad0e7000-0000-4000-a000-000000000001',null,true),            -- guest
('ad0e7000-0000-4000-a000-000000000002','adopt-new@example.invalid',false),   -- brand-new account
('ad0e7000-0000-4000-a000-000000000003','adopt-old@example.invalid',false),   -- account with its own data
('ad0e7000-0000-4000-a000-000000000004',null,true);            -- second guest
insert into public.restaurants(id,record,location) values
('adopt-place-a','{"name":"Adopt A"}',extensions.st_geogfromtext('POINT(-80.5 43.5)')),
('adopt-place-b','{"name":"Adopt B"}',extensions.st_geogfromtext('POINT(-80.5 43.5)'));
insert into public.taste_profiles(user_id,profile,answers,updated_at) values
('ad0e7000-0000-4000-a000-000000000001','{"v":"guest"}','{"g":1}',now()),
('ad0e7000-0000-4000-a000-000000000003','{"v":"old"}','{"o":1}',now()-interval '30 days'),
('ad0e7000-0000-4000-a000-000000000004','{"v":"guest-2"}','{"g":2}',now()-interval '60 days');
insert into public.location_preferences(user_id,home_address) values
('ad0e7000-0000-4000-a000-000000000001','{"lat":1,"lng":1,"label":"Guest home"}'),
('ad0e7000-0000-4000-a000-000000000003','{"lat":2,"lng":2,"label":"Account home"}');
insert into public.saved_places(user_id,place_id) values ('ad0e7000-0000-4000-a000-000000000001','adopt-place-a');
insert into public.restaurant_feedback(user_id,place_id,sentiment,updated_at) values
('ad0e7000-0000-4000-a000-000000000001','adopt-place-a','like',now()),
('ad0e7000-0000-4000-a000-000000000004','adopt-place-b','dislike',now()-interval '1 day'),
('ad0e7000-0000-4000-a000-000000000003','adopt-place-b','like',now());
insert into public.search_conversations(id,user_id,title,input,active_search_id) values
('ad0e7000-1111-4000-a000-000000000001','ad0e7000-0000-4000-a000-000000000001','Guest noodles','{}','ad0e7000-2222-4000-a000-000000000001');
insert into public.meal_checkins(user_id,place_id,search_id) values ('ad0e7000-0000-4000-a000-000000000001','adopt-place-a','ad0e7000-1111-4000-a000-000000000001');

-- Only the service role may call it, and never into a guest or out of a full account.
do $$ begin
  if has_function_privilege('authenticated','public.adopt_guest(uuid,uuid)','EXECUTE') then raise exception 'Signed-in users can adopt'; end if;
  if has_function_privilege('anon','public.adopt_guest(uuid,uuid)','EXECUTE') then raise exception 'Anonymous callers can adopt'; end if;
  begin perform private.adopt_guest('ad0e7000-0000-4000-a000-000000000002','ad0e7000-0000-4000-a000-000000000003'); raise exception 'adopted a full account';
  exception when others then if sqlerrm = 'adopted a full account' then raise; end if; end;
  begin perform private.adopt_guest('ad0e7000-0000-4000-a000-000000000001','ad0e7000-0000-4000-a000-000000000004'); raise exception 'adopted into a guest';
  exception when others then if sqlerrm = 'adopted into a guest' then raise; end if; end;
end $$;

-- A brand-new account receives everything.
do $$ begin if not private.adopt_guest('ad0e7000-0000-4000-a000-000000000001','ad0e7000-0000-4000-a000-000000000002') then raise exception 'First adoption reported no move'; end if; end $$;
do $$ declare n uuid:='ad0e7000-0000-4000-a000-000000000002'; begin
  if (select profile->>'v' from public.taste_profiles where user_id=n) is distinct from 'guest' then raise exception 'Tastes did not move'; end if;
  if (select home_address->>'label' from public.location_preferences where user_id=n) is distinct from 'Guest home' then raise exception 'Home did not move'; end if;
  if not exists(select 1 from public.saved_places where user_id=n and place_id='adopt-place-a') then raise exception 'Saved place did not move'; end if;
  if not exists(select 1 from public.restaurant_feedback where user_id=n and place_id='adopt-place-a' and sentiment='like') then raise exception 'Like did not move'; end if;
  if (select user_id from public.search_conversations where id='ad0e7000-1111-4000-a000-000000000001') <> n then raise exception 'Search list did not move'; end if;
  if (select search_id from public.meal_checkins where user_id=n) is distinct from 'ad0e7000-1111-4000-a000-000000000001' then raise exception 'Meal did not move'; end if;
end $$;

-- An existing account keeps its newer tastes, its home and its newer opinions, and gains the rest.
select private.adopt_guest('ad0e7000-0000-4000-a000-000000000004','ad0e7000-0000-4000-a000-000000000003');
do $$ declare o uuid:='ad0e7000-0000-4000-a000-000000000003'; begin
  if (select profile->>'v' from public.taste_profiles where user_id=o) <> 'old' then raise exception 'Older guest tastes replaced newer account tastes'; end if;
  if (select home_address->>'label' from public.location_preferences where user_id=o) <> 'Account home' then raise exception 'Account home replaced'; end if;
  if (select sentiment from public.restaurant_feedback where user_id=o and place_id='adopt-place-b') <> 'like' then raise exception 'Older guest opinion replaced newer one'; end if;
end $$;
-- Deleting the guests afterwards leaves the adopted data with its new owners, and a repeat call is a no-op.
delete from auth.users where id in ('ad0e7000-0000-4000-a000-000000000001','ad0e7000-0000-4000-a000-000000000004');
do $$ begin
  if not exists(select 1 from public.search_conversations where id='ad0e7000-1111-4000-a000-000000000001') then raise exception 'Adopted search was deleted with the guest'; end if;
  if private.adopt_guest('ad0e7000-0000-4000-a000-000000000001','ad0e7000-0000-4000-a000-000000000002') then raise exception 'Repeat adoption reported a move'; end if;
end $$;
rollback;
