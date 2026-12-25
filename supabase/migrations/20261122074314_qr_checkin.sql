alter table rsvps add column checkin_code uuid not null default gen_random_uuid() unique;
-- hide codes from other users: column-level select
revoke select on rsvps from authenticated, anon;
grant select (id,event_id,member_id,status,confirmed_at,offered_at,checked_in_at,created_at,updated_at) on rsvps to authenticated;

-- fresh code whenever someone re-RSVPs
create or replace function rsvp(e uuid) returns text language plpgsql security definer set search_path=public as $$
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
  on conflict(event_id,member_id) do update set status=excluded.status, created_at=now(), updated_at=now(), confirmed_at=null, offered_at=null, checked_in_at=null, checkin_code=gen_random_uuid();
  return st;
end $$;

-- attendee fetches only their own ticket
create function my_ticket(e uuid) returns uuid language sql stable security definer set search_path=public as $$
  select checkin_code from rsvps where event_id=e and member_id=auth.uid() and status='going' $$;

-- organiser scans a ticket
create function checkin_by_code(e uuid, code text) returns json language plpgsql security definer set search_path=public as $$
declare r record; c uuid;
begin
  perform _own(e);
  begin c := replace(code,'EF1:','')::uuid; exception when others then raise exception 'Not an EventFull ticket'; end;
  select r2.*, m.name into r from rsvps r2 join members m on m.id=r2.member_id where r2.checkin_code=c;
  if not found then raise exception 'Ticket not recognised'; end if;
  if r.event_id<>e then raise exception '% has a ticket for a different event', r.name; end if;
  if r.status<>'going' then raise exception '%''s RSVP is not active (%)', r.name, r.status; end if;
  if r.checked_in_at is not null then return json_build_object('name',r.name,'already',true); end if;
  update rsvps set checked_in_at=now(), updated_at=now() where id=r.id;
  return json_build_object('name',r.name,'already',false);
end $$;
revoke execute on function my_ticket(uuid), checkin_by_code(uuid,text) from public, anon;
grant execute on function my_ticket(uuid), checkin_by_code(uuid,text) to authenticated;
