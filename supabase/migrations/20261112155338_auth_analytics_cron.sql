-- clear pilot test data created before auth existed
delete from events; delete from members;

alter table members add column email text unique, add column onboarded boolean default false, add column last_seen_at timestamptz;
alter table events add column reminded_at timestamptz;
create table admins(email text primary key);
create table activity(id bigserial primary key, user_id uuid references members(id) on delete set null, kind text not null, event_id uuid references events(id) on delete set null, meta jsonb default '{}', at timestamptz default now());
create index on activity(at desc); create index on activity(user_id, kind);
alter table admins enable row level security; alter table activity enable row level security;

create function is_isb(e text) returns boolean language sql immutable as $$ select lower(e) like '%@isb.edu' or lower(e) like '%.isb.edu' $$;
create function is_admin() returns boolean language sql stable security definer set search_path=public as $$ select exists(select 1 from admins a join auth.users u on lower(u.email)=lower(a.email) where u.id=auth.uid()) $$;

-- new auth user -> domain check + member profile
create function handle_new_user() returns trigger language plpgsql security definer set search_path=public as $$
declare nm text;
begin
  if not is_isb(new.email) then raise exception 'Only isb.edu accounts can sign in to EventFull'; end if;
  nm := coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name');
  insert into members(id,name,email,onboarded) values(new.id, coalesce(nm, initcap(replace(replace(split_part(new.email,'@',1),'_',' '),'.',' '))), lower(new.email), nm is not null)
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created before insert on auth.users for each row execute function handle_new_user();

-- RLS: signed-in users only
drop policy r on clubs; drop policy r on members; drop policy w on members; drop policy r on events; drop policy w on events;
drop policy r on rsvps; drop policy r on updates; drop policy r on notifications; drop policy u on notifications;
create policy r on clubs for select to authenticated using (true);
create policy r on members for select to authenticated using (true);
create policy u on members for update to authenticated using (id=auth.uid()) with check (id=auth.uid());
revoke select, update on members from authenticated, anon;
grant select (id,name,onboarded) on members to authenticated;
grant update (name,onboarded) on members to authenticated;
create policy r on events for select to authenticated using (true);
create policy w on events for insert to authenticated with check (organiser_id=auth.uid());
create policy r on rsvps for select to authenticated using (true);
create policy r on updates for select to authenticated using (true);
create policy r on notifications for select to authenticated using (member_id=auth.uid());
create policy u on notifications for update to authenticated using (member_id=auth.uid()) with check (member_id=auth.uid());

-- activity logging triggers
create function log_event_created() returns trigger language plpgsql security definer set search_path=public as $$
begin insert into activity(user_id,kind,event_id,meta) values(new.organiser_id,'event_created',new.id,jsonb_build_object('title',new.title,'capacity',new.capacity)); return new; end $$;
create trigger t_event_created after insert on events for each row execute function log_event_created();
create function log_rsvp() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if tg_op='INSERT' or new.status is distinct from old.status then insert into activity(user_id,kind,event_id,meta) values(new.member_id,'rsvp_'||new.status,new.event_id,'{}'); end if;
  if tg_op='UPDATE' and new.confirmed_at is not null and old.confirmed_at is null and new.status='going' and old.status='going' then insert into activity(user_id,kind,event_id) values(new.member_id,'rsvp_confirmed',new.event_id); end if;
  if tg_op='UPDATE' and new.checked_in_at is not null and old.checked_in_at is null then insert into activity(user_id,kind,event_id) values(new.member_id,'checked_in',new.event_id); end if;
  return new;
end $$;
create trigger t_rsvp after insert or update on rsvps for each row execute function log_rsvp();

create function log_login() returns void language plpgsql security definer set search_path=public as $$
begin
  if auth.uid() is null then return; end if;
  update members set last_seen_at=now() where id=auth.uid();
  insert into activity(user_id,kind) values(auth.uid(),'login');
end $$;

-- replace member RPCs with auth.uid()-based versions
drop function rsvp(uuid,uuid); drop function cancel_rsvp(uuid,uuid); drop function confirm_rsvp(uuid,uuid);
drop function accept_offer(uuid,uuid); drop function decline_offer(uuid,uuid); drop function check_in(uuid,uuid,boolean);
drop function post_update(uuid,text); drop function cancel_event(uuid); drop function remind_unconfirmed(uuid); drop function sweep_event(uuid,boolean);

create function _own(e uuid) returns void language plpgsql stable security definer set search_path=public as $$
begin if not exists(select 1 from events where id=e and organiser_id=auth.uid()) then raise exception 'Only this event''s organiser can do that'; end if; end $$;

create function rsvp(e uuid) returns text language plpgsql security definer set search_path=public as $$
declare ev record; st text; cur text; m uuid := auth.uid();
begin
  if m is null then raise exception 'Please sign in'; end if;
  select * into ev from events where id=e for update;
  if ev.status<>'scheduled' then raise exception 'This event was cancelled'; end if;
  if ev.starts_at < now() then raise exception 'This event has already started'; end if;
  select status into cur from rsvps where event_id=e and member_id=m;
  if cur in ('going','offered','waitlist') then return cur; end if;
  if _taken(e) < ev.capacity and not exists(select 1 from rsvps where event_id=e and status='waitlist') then st:='going'; else st:='waitlist'; end if;
  insert into rsvps(event_id,member_id,status) values(e,m,st)
  on conflict(event_id,member_id) do update set status=excluded.status, created_at=now(), updated_at=now(), confirmed_at=null, offered_at=null;
  return st;
end $$;
create function cancel_rsvp(e uuid) returns void language plpgsql security definer set search_path=public as $$
begin perform 1 from events where id=e for update;
  update rsvps set status='cancelled', updated_at=now() where event_id=e and member_id=auth.uid() and status in ('going','offered','waitlist');
  perform _offer_next(e); end $$;
create function confirm_rsvp(e uuid) returns void language sql security definer set search_path=public as $$
  update rsvps set confirmed_at=now(), updated_at=now() where event_id=e and member_id=auth.uid() and status='going' $$;
create function accept_offer(e uuid) returns void language sql security definer set search_path=public as $$
  update rsvps set status='going', confirmed_at=now(), updated_at=now() where event_id=e and member_id=auth.uid() and status='offered' $$;
create function decline_offer(e uuid) returns void language plpgsql security definer set search_path=public as $$
begin perform 1 from events where id=e for update;
  update rsvps set status='declined', updated_at=now() where event_id=e and member_id=auth.uid() and status='offered';
  perform _offer_next(e); end $$;

-- organiser RPCs (owner only)
create function check_in(e uuid, m uuid, undo boolean default false) returns void language plpgsql security definer set search_path=public as $$
begin perform _own(e);
  update rsvps set checked_in_at = case when undo then null else now() end, updated_at=now() where event_id=e and member_id=m and status='going'; end $$;
create function post_update(e uuid, msg text) returns void language plpgsql security definer set search_path=public as $$
declare ev record; r record;
begin perform _own(e); select * into ev from events where id=e;
  insert into updates(event_id,message) values(e,msg);
  for r in select member_id from rsvps where event_id=e and status in ('going','offered','waitlist') loop perform _notify(r.member_id, e, '"'||ev.title||'": '||msg); end loop; end $$;
create function cancel_event(e uuid) returns void language plpgsql security definer set search_path=public as $$
declare ev record; r record;
begin perform _own(e); update events set status='cancelled' where id=e returning * into ev;
  for r in select member_id from rsvps where event_id=e and status in ('going','offered','waitlist') loop perform _notify(r.member_id, e, '"'||ev.title||'" has been cancelled by the organiser.'); end loop; end $$;

create function _remind(e uuid) returns int language plpgsql security definer set search_path=public as $$
declare ev record; n int := 0; r record;
begin select * into ev from events where id=e;
  for r in select member_id from rsvps where event_id=e and status='going' and confirmed_at is null loop
    perform _notify(r.member_id, e, 'Please confirm you''re still coming to "'||ev.title||'". Unconfirmed spots are released 2 hours before the start.'); n := n+1; end loop;
  update events set reminded_at=now() where id=e; return n; end $$;
create function remind_unconfirmed(e uuid) returns int language plpgsql security definer set search_path=public as $$
begin perform _own(e); return _remind(e); end $$;

create function _sweep(e uuid, force boolean) returns int language plpgsql security definer set search_path=public as $$
declare ev record; n int := 0; r record;
begin select * into ev from events where id=e for update;
  if ev.status<>'scheduled' or ev.starts_at < now() then return 0; end if;
  if not force and now() < ev.starts_at - interval '2 hours' then return 0; end if;
  for r in select id, member_id from rsvps where event_id=e and status='going' and confirmed_at is null loop
    update rsvps set status='released', updated_at=now() where id=r.id;
    perform _notify(r.member_id, e, 'Your spot at "'||ev.title||'" was released because it wasn''t confirmed. You can rejoin the waitlist.'); n := n+1; end loop;
  perform _offer_next(e); return n; end $$;
create function release_unconfirmed(e uuid) returns int language plpgsql security definer set search_path=public as $$
begin perform _own(e); return _sweep(e, true); end $$;

-- background job: second confirm prompt at T-6h, release at T-2h
create function run_auto_release() returns void language plpgsql security definer set search_path=public as $$
declare ev record;
begin
  for ev in select id from events where status='scheduled' and reminded_at is null and starts_at between now()+interval '2 hours' and now()+interval '6 hours' loop perform _remind(ev.id); end loop;
  for ev in select distinct e.id from events e join rsvps r on r.event_id=e.id where e.status='scheduled' and r.status='going' and r.confirmed_at is null and e.starts_at between now() and now()+interval '2 hours' loop perform _sweep(ev.id, false); end loop;
end $$;
create extension if not exists pg_cron;
select cron.schedule('eventfull-auto-release', '*/5 * * * *', 'select public.run_auto_release()');

-- analytics (admins only)
create function analytics(days int default 30) returns json language plpgsql stable security definer set search_path=public as $$
declare out json;
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  select json_build_object(
    'totals', (select json_build_object(
      'users',(select count(*) from members),
      'active_7d',(select count(distinct user_id) from activity where kind='login' and at>now()-interval '7 days'),
      'logins',(select count(*) from activity where kind='login' and at>now()-make_interval(days=>days)),
      'events',(select count(*) from events where created_at>now()-make_interval(days=>days)),
      'rsvps',(select count(*) from activity where kind in ('rsvp_going','rsvp_waitlist') and at>now()-make_interval(days=>days)),
      'checkins',(select count(*) from activity where kind='checked_in' and at>now()-make_interval(days=>days)))),
    'daily', (select coalesce(json_agg(x order by x.day),'[]') from (
      select d::date as day,
        (select count(*) from activity a where a.kind='login' and a.at::date=d::date) logins,
        (select count(*) from activity a where a.kind='event_created' and a.at::date=d::date) events,
        (select count(*) from activity a where a.kind in ('rsvp_going','rsvp_waitlist') and a.at::date=d::date) rsvps
      from generate_series(current_date-(days-1), current_date, '1 day') d) x),
    'users', (select coalesce(json_agg(u order by u.last_seen desc nulls last),'[]') from (
      select m.id, m.name, m.email, m.created_at joined, m.last_seen_at last_seen,
        (select count(*) from activity a where a.user_id=m.id and a.kind='login') logins,
        (select count(*) from events e where e.organiser_id=m.id) events_created,
        (select count(*) from activity a where a.user_id=m.id and a.kind in ('rsvp_going','rsvp_waitlist')) rsvps,
        (select count(*) from rsvps r where r.member_id=m.id and r.confirmed_at is not null) confirmed,
        (select count(*) from rsvps r where r.member_id=m.id and r.checked_in_at is not null) checkins,
        (select count(*) from rsvps r join events e on e.id=r.event_id where r.member_id=m.id and r.status='going' and r.checked_in_at is null and e.starts_at<now()-interval '3 hours') no_shows,
        (select count(*) from rsvps r where r.member_id=m.id and r.status='released') released
      from members m) u),
    'events', (select coalesce(json_agg(x order by x.starts_at desc),'[]') from (
      select e.id, e.title, e.starts_at, e.capacity, e.status, c.name club, m.name organiser,
        count(r.*) filter (where r.status in ('going','offered')) going, count(r.*) filter (where r.status='waitlist') waitlist,
        count(r.*) filter (where r.confirmed_at is not null and r.status='going') confirmed, count(r.*) filter (where r.checked_in_at is not null) checked_in,
        count(r.*) filter (where r.status='released') released
      from events e left join clubs c on c.id=e.club_id left join members m on m.id=e.organiser_id left join rsvps r on r.event_id=e.id
      group by e.id, c.name, m.name) x),
    'recent', (select coalesce(json_agg(x),'[]') from (
      select a.at, a.kind, a.user_id, m.name, m.email, ev.title event from activity a left join members m on m.id=a.user_id left join events ev on ev.id=a.event_id order by a.at desc limit 100) x)
  ) into out;
  return out;
end $$;

-- lock down function access
revoke execute on all functions in schema public from public, anon;
grant execute on function rsvp(uuid), cancel_rsvp(uuid), confirm_rsvp(uuid), accept_offer(uuid), decline_offer(uuid), check_in(uuid,uuid,boolean),
  post_update(uuid,text), cancel_event(uuid), remind_unconfirmed(uuid), release_unconfirmed(uuid), log_login(), analytics(int), is_admin(), is_isb(text), _taken(uuid) to authenticated;
revoke execute on function _notify(uuid,uuid,text), _offer_next(uuid), _remind(uuid), _sweep(uuid,boolean), run_auto_release(), _own(uuid) from authenticated;
grant execute on function handle_new_user() to supabase_auth_admin;
alter publication supabase_realtime add table activity;
