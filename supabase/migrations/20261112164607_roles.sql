alter table members add column role text not null default 'student' check (role in ('student','organiser'));
grant select (role) on members to authenticated;
update members set role='organiser' where email='ananya.eventfull@isb.edu' or id in (select organiser_id from events);

create function is_organiser() returns boolean language sql stable security definer set search_path=public as $$ select exists(select 1 from members where id=auth.uid() and role='organiser') $$;
drop policy w on events;
create policy w on events for insert to authenticated with check (organiser_id=auth.uid() and is_organiser());

create function set_role(u uuid, r text) returns void language plpgsql security definer set search_path=public as $$
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  update members set role=r where id=u;
  insert into activity(user_id,kind,meta) values(u,'role_changed',jsonb_build_object('role',r,'by',auth.uid()));
end $$;
revoke execute on function set_role(uuid,text), is_organiser() from public, anon;
grant execute on function set_role(uuid,text), is_organiser() to authenticated;

-- add role to the analytics users list
do $$ declare src text; begin
  select pg_get_functiondef('public.analytics(int)'::regprocedure) into src;
  src := replace(src, 'select m.id, m.name, m.email, m.created_at joined', 'select m.id, m.name, m.email, m.role, m.created_at joined');
  execute src;
end $$;
select email, role from members order by role desc;
