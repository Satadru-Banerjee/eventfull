create table clubs(id uuid primary key default gen_random_uuid(), name text not null, emoji text default '🎯', color text default '#4f46e5', created_at timestamptz default now());
create table members(id uuid primary key default gen_random_uuid(), name text not null, created_at timestamptz default now());
create table events(id uuid primary key default gen_random_uuid(), club_id uuid references clubs(id) on delete cascade, title text not null, description text, venue text, starts_at timestamptz not null, capacity int not null check (capacity>0), organiser_id uuid references members(id), status text not null default 'scheduled' check (status in ('scheduled','cancelled')), created_at timestamptz default now());
create table rsvps(id uuid primary key default gen_random_uuid(), event_id uuid references events(id) on delete cascade, member_id uuid references members(id) on delete cascade, status text not null check (status in ('going','offered','waitlist','cancelled','released','declined')), confirmed_at timestamptz, offered_at timestamptz, checked_in_at timestamptz, created_at timestamptz default now(), updated_at timestamptz default now(), unique(event_id, member_id));
create table updates(id uuid primary key default gen_random_uuid(), event_id uuid references events(id) on delete cascade, message text not null, created_at timestamptz default now());
create table notifications(id uuid primary key default gen_random_uuid(), member_id uuid references members(id) on delete cascade, event_id uuid references events(id) on delete cascade, message text not null, read boolean default false, created_at timestamptz default now());
create index on rsvps(event_id, status, created_at);
create index on notifications(member_id, created_at desc);

alter table clubs enable row level security; alter table members enable row level security; alter table events enable row level security;
alter table rsvps enable row level security; alter table updates enable row level security; alter table notifications enable row level security;
create policy r on clubs for select using (true);
create policy r on members for select using (true);
create policy w on members for insert with check (true);
create policy r on events for select using (true);
create policy w on events for insert with check (true);
create policy r on rsvps for select using (true);
create policy r on updates for select using (true);
create policy r on notifications for select using (true);
create policy u on notifications for update using (true) with check (true);

create function _notify(m uuid, e uuid, msg text) returns void language sql security definer set search_path=public as $$ insert into notifications(member_id,event_id,message) values(m,e,msg) $$;
create function _taken(e uuid) returns int language sql stable set search_path=public as $$ select count(*)::int from rsvps where event_id=e and status in ('going','offered') $$;
create function _offer_next(e uuid) returns void language plpgsql security definer set search_path=public as $$
declare r record; ev record;
begin
  select * into ev from events where id=e;
  while _taken(e) < ev.capacity loop
    select * into r from rsvps where event_id=e and status='waitlist' order by created_at limit 1;
    exit when not found;
    update rsvps set status='offered', offered_at=now(), updated_at=now() where id=r.id;
    perform _notify(r.member_id, e, 'A spot opened up for "'||ev.title||'". Accept it to lock your place.');
  end loop;
end $$;

create function rsvp(e uuid, m uuid) returns text language plpgsql security definer set search_path=public as $$
declare ev record; st text; cur text;
begin
  select * into ev from events where id=e for update;
  if ev.status<>'scheduled' then raise exception 'This event was cancelled'; end if;
  select status into cur from rsvps where event_id=e and member_id=m;
  if cur in ('going','offered','waitlist') then return cur; end if;
  if _taken(e) < ev.capacity and not exists(select 1 from rsvps where event_id=e and status='waitlist') then st:='going'; else st:='waitlist'; end if;
  insert into rsvps(event_id,member_id,status) values(e,m,st)
  on conflict(event_id,member_id) do update set status=excluded.status, created_at=now(), updated_at=now(), confirmed_at=null, offered_at=null;
  return st;
end $$;

create function cancel_rsvp(e uuid, m uuid) returns void language plpgsql security definer set search_path=public as $$
begin
  perform 1 from events where id=e for update;
  update rsvps set status='cancelled', updated_at=now() where event_id=e and member_id=m and status in ('going','offered','waitlist');
  perform _offer_next(e);
end $$;

create function confirm_rsvp(e uuid, m uuid) returns void language sql security definer set search_path=public as $$
  update rsvps set confirmed_at=now(), updated_at=now() where event_id=e and member_id=m and status='going' $$;

create function accept_offer(e uuid, m uuid) returns void language sql security definer set search_path=public as $$
  update rsvps set status='going', confirmed_at=now(), updated_at=now() where event_id=e and member_id=m and status='offered' $$;

create function decline_offer(e uuid, m uuid) returns void language plpgsql security definer set search_path=public as $$
begin
  perform 1 from events where id=e for update;
  update rsvps set status='declined', updated_at=now() where event_id=e and member_id=m and status='offered';
  perform _offer_next(e);
end $$;

create function remind_unconfirmed(e uuid) returns int language plpgsql security definer set search_path=public as $$
declare ev record; n int := 0; r record;
begin
  select * into ev from events where id=e;
  for r in select member_id from rsvps where event_id=e and status='going' and confirmed_at is null loop
    perform _notify(r.member_id, e, 'Please confirm you''re still coming to "'||ev.title||'". Unconfirmed spots are released 2 hours before the start.');
    n := n+1;
  end loop;
  return n;
end $$;

create function sweep_event(e uuid, force boolean default false) returns int language plpgsql security definer set search_path=public as $$
declare ev record; n int := 0; r record;
begin
  select * into ev from events where id=e for update;
  if ev.status<>'scheduled' or ev.starts_at < now() then return 0; end if;
  if not force and now() < ev.starts_at - interval '2 hours' then return 0; end if;
  for r in select id, member_id from rsvps where event_id=e and status='going' and confirmed_at is null loop
    update rsvps set status='released', updated_at=now() where id=r.id;
    perform _notify(r.member_id, e, 'Your spot at "'||ev.title||'" was released because it wasn''t confirmed. You can rejoin the waitlist.');
    n := n+1;
  end loop;
  perform _offer_next(e);
  return n;
end $$;

create function check_in(e uuid, m uuid, undo boolean default false) returns void language sql security definer set search_path=public as $$
  update rsvps set checked_in_at = case when undo then null else now() end, updated_at=now() where event_id=e and member_id=m and status='going' $$;

create function post_update(e uuid, msg text) returns void language plpgsql security definer set search_path=public as $$
declare ev record; r record;
begin
  select * into ev from events where id=e;
  insert into updates(event_id,message) values(e,msg);
  for r in select member_id from rsvps where event_id=e and status in ('going','offered','waitlist') loop
    perform _notify(r.member_id, e, '"'||ev.title||'": '||msg);
  end loop;
end $$;

create function cancel_event(e uuid) returns void language plpgsql security definer set search_path=public as $$
declare ev record; r record;
begin
  update events set status='cancelled' where id=e returning * into ev;
  for r in select member_id from rsvps where event_id=e and status in ('going','offered','waitlist') loop
    perform _notify(r.member_id, e, '"'||ev.title||'" has been cancelled by the organiser.');
  end loop;
end $$;

revoke execute on function _notify(uuid,uuid,text), _offer_next(uuid) from public, anon, authenticated;

alter publication supabase_realtime add table events, rsvps, updates, notifications;

insert into clubs(name,emoji,color) values
('Running Club','🏃','#0ea5e9'),('Book Club','📚','#a855f7'),('Photography SIG','📷','#f59e0b'),
('Finance Club','💹','#10b981'),('Music Society','🎸','#ef4444'),('Quiz Club','🧠','#6366f1');
