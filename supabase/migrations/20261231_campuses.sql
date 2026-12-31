-- Multi-campus (Gold): one school, several campuses. A staff member tied to a campus sees
-- and changes only that campus. Head staff (no campus) see everything, or choose one to view.
create table if not exists public.campuses (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  name       text not null check (btrim(name) <> '' and length(name) <= 80 and name !~ '[<>]'),
  created_at timestamptz not null default now(),
  unique (school_id, name)
);
alter table public.campuses enable row level security;
revoke all on public.campuses from anon, authenticated;   -- reached only through the functions below

alter table public.students add column if not exists campus_id uuid references public.campuses(id);
alter table public.users add column if not exists campus_id uuid references public.campuses(id);
alter table public.users add column if not exists viewing_campus_id uuid references public.campuses(id) on delete set null;
create index if not exists idx_students_campus on public.students (campus_id);

-- The campus the caller is limited to right now, or null for no limit.
create or replace function public.crs_campus_scope() returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(campus_id, viewing_campus_id) from public.users
   where lower(email) = lower(auth.jwt() ->> 'email')
     and role::text in ('admin', 'teacher', 'accountant', 'admission_officer')
   limit 1
$$;

create or replace function public.crs_student_visible(p_student uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.crs_campus_scope() is null
      or exists (select 1 from public.students where id = p_student and campus_id = public.crs_campus_scope())
$$;

drop policy if exists crs_campus on public.students;
create policy crs_campus on public.students as restrictive for all
  using ((select public.crs_campus_scope()) is null or campus_id = (select public.crs_campus_scope()));

do $$
declare t text;
begin
  foreach t in array array['attendance', 'results', 'fees', 'student_positions', 'result_comments',
    'promotion_history', 'student_documents', 'certificates', 'parent_payment_transactions', 'payment_proofs']
  loop
    execute format('drop policy if exists crs_campus on public.%I', t);
    execute format('create policy crs_campus on public.%I as restrictive for all
      using ((select public.crs_campus_scope()) is null or public.crs_student_visible(student_id))', t);
  end loop;
end $$;

-- A new student joins the campus of whoever adds them.
create or replace function public.crs_student_campus() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.campus_id := coalesce(new.campus_id, public.crs_campus_scope());
  if new.campus_id is not null and not exists
     (select 1 from public.campuses where id = new.campus_id and school_id = new.school_id) then
    raise exception 'That campus belongs to another school.';
  end if;
  return new;
end $$;
drop trigger if exists crs_student_campus on public.students;
create trigger crs_student_campus before insert or update of campus_id on public.students
  for each row execute function public.crs_student_campus();

-- Nobody can free themselves from a campus; only head administrators set them.
create or replace function public.crs_user_campus() returns trigger
language plpgsql security definer set search_path = public as $$
declare me record; v_email text := lower(auth.jwt() ->> 'email');
begin
  if new.campus_id is not null and not exists
     (select 1 from public.campuses where id = new.campus_id and school_id = new.school_id) then
    raise exception 'That campus belongs to another school.';
  end if;
  if v_email is null then return new; end if;   -- server functions and SQL
  select role::text as role, campus_id, school_id into me from public.users where lower(email) = v_email limit 1;
  if me.role = 'super_admin' then return new; end if;
  if tg_op = 'INSERT' then
    if me.campus_id is not null then new.campus_id := me.campus_id; end if;
    new.viewing_campus_id := null;
    return new;
  end if;
  if new.campus_id is distinct from old.campus_id
     and (me.role is distinct from 'admin' or me.campus_id is not null or me.school_id is distinct from old.school_id) then
    raise exception 'Only the head administrator can change a campus.';
  end if;
  if new.viewing_campus_id is distinct from old.viewing_campus_id and lower(old.email) <> v_email
     and pg_trigger_depth() = 1 then
    new.viewing_campus_id := old.viewing_campus_id;
  end if;
  return new;
end $$;
drop trigger if exists crs_user_campus on public.users;
create trigger crs_user_campus before insert or update on public.users
  for each row execute function public.crs_user_campus();

-- Scans and other server-side writes skip row rules, so campus staff are checked here too.
create or replace function public.crs_attendance_campus() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_fixed uuid;
begin
  select campus_id into v_fixed from public.users where lower(email) = lower(auth.jwt() ->> 'email') limit 1;
  if v_fixed is not null and not exists (select 1 from public.students where id = new.student_id and campus_id = v_fixed) then
    raise exception 'This student belongs to another campus.';
  end if;
  return new;
end $$;
drop trigger if exists crs_attendance_campus on public.attendance;
create trigger crs_attendance_campus before insert or update on public.attendance
  for each row execute function public.crs_attendance_campus();

create or replace function public.crs_is_head_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.users where lower(email) = lower(auth.jwt() ->> 'email')
    and role::text = 'admin' and campus_id is null) and public.crs_school_ok()
$$;

create or replace function public.crs_campus_info() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'enabled', exists (select 1 from public.subscriptions b where b.school_id = u.school_id and b.plan = 'gold'),
    'manage', public.crs_is_head_admin(),
    'fixed', u.campus_id,
    'viewing', u.viewing_campus_id,
    'unassigned', case when public.crs_is_head_admin() then
       (select count(*) from public.students s where s.school_id = u.school_id and s.campus_id is null) end,
    'campuses', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name)
       from public.campuses c where c.school_id = u.school_id
        and (u.campus_id is null or c.id = u.campus_id)), '[]'))
  from public.users u
  where lower(u.email) = lower(auth.jwt() ->> 'email')
    and u.role::text in ('admin', 'teacher', 'accountant', 'admission_officer')
  limit 1
$$;

create or replace function public.crs_view_campus(p_campus uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.users u set viewing_campus_id = p_campus
   where lower(u.email) = lower(auth.jwt() ->> 'email') and u.campus_id is null
     and (p_campus is null or exists (select 1 from public.campuses c where c.id = p_campus and c.school_id = u.school_id));
  if not found then raise exception 'You cannot view that campus.'; end if;
end $$;

create or replace function public.crs_save_campus(p_id uuid, p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_school uuid := public.get_my_school_id_by_email(); v_id uuid;
begin
  if not public.crs_is_head_admin() then raise exception 'Only the head administrator can manage campuses.'; end if;
  if not exists (select 1 from public.subscriptions where school_id = v_school and plan = 'gold') then
    raise exception 'Multiple campuses are part of the Gold plan.';
  end if;
  if p_id is null then
    insert into public.campuses (school_id, name) values (v_school, btrim(p_name)) returning id into v_id;
  else
    update public.campuses set name = btrim(p_name) where id = p_id and school_id = v_school returning id into v_id;
  end if;
  return v_id;
end $$;

create or replace function public.crs_delete_campus(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.crs_is_head_admin() then raise exception 'Only the head administrator can manage campuses.'; end if;
  if exists (select 1 from public.students where campus_id = p_id)
     or exists (select 1 from public.users where campus_id = p_id) then
    raise exception 'Move its students and staff to another campus first.';
  end if;
  delete from public.campuses where id = p_id and school_id = public.get_my_school_id_by_email();
end $$;

-- Move a class (or, with no class, everyone not yet on a campus) to a campus.
create or replace function public.crs_move_students(p_campus uuid, p_class text, p_student uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare v_school uuid := public.get_my_school_id_by_email(); n integer;
begin
  if not public.crs_is_head_admin() then raise exception 'Only the head administrator can move students.'; end if;
  if not exists (select 1 from public.campuses where id = p_campus and school_id = v_school) then
    raise exception 'Choose a campus.';
  end if;
  update public.students set campus_id = p_campus
   where school_id = v_school
     and case when p_student is not null then id = p_student
              when p_class is not null then class = p_class
              else campus_id is null end;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.crs_set_staff_campus(p_user uuid, p_campus uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.crs_is_head_admin() then raise exception 'Only the head administrator can change a campus.'; end if;
  update public.users set campus_id = p_campus, viewing_campus_id = null
   where id = p_user and school_id = public.get_my_school_id_by_email()
     and role::text in ('admin', 'teacher', 'accountant', 'admission_officer')
     and lower(email) <> lower(auth.jwt() ->> 'email');
  if not found then raise exception 'That person cannot be assigned. You cannot assign yourself.'; end if;
end $$;

revoke execute on function public.crs_campus_info(), public.crs_view_campus(uuid), public.crs_save_campus(uuid, text),
  public.crs_delete_campus(uuid), public.crs_move_students(uuid, text, uuid), public.crs_set_staff_campus(uuid, uuid)
  from public, anon;
grant execute on function public.crs_campus_info(), public.crs_view_campus(uuid), public.crs_save_campus(uuid, text),
  public.crs_delete_campus(uuid), public.crs_move_students(uuid, text, uuid), public.crs_set_staff_campus(uuid, uuid)
  to authenticated;
