-- Security, part A. Apply BEFORE publishing the matching app update.
-- Safe to run more than once. Only narrows access, apart from verify_certificate.
begin;

-- False when the caller's school is suspended. True for Super Admins and visitors.
create or replace function public.crs_school_ok() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select coalesce(s.status, 'active') = 'active'
       and not exists (select 1 from public.subscriptions b where b.school_id = s.id and b.status = 'suspended')
    from public.users u join public.schools s on s.id = u.school_id
    where lower(u.email) = lower(auth.jwt() ->> 'email') limit 1), true)
$$;

-- Suspended schools lose access to their records. Left readable so they can see
-- why and get help: own account, school, subscription, audit and support.
do $$
declare t text;
begin
  for t in
    select c.table_name from information_schema.columns c
    join pg_tables p on p.schemaname = c.table_schema and p.tablename = c.table_name
    where c.table_schema = 'public' and c.column_name = 'school_id' and p.rowsecurity
      and c.table_name not in ('users','audit_logs','login_activity','support_requests',
                               'subscriptions','subscription_payments','subscription_history')
  loop
    perform public.crs_restrict(('public.' || t)::regclass, 'crs_school_active', 'all', 'public.crs_school_ok()');
  end loop;
end $$;
select public.crs_restrict('public.users', 'crs_school_active_sel', 'select',
  'public.crs_school_ok() or lower(email) = lower(auth.jwt() ->> ''email'')');
select public.crs_restrict('public.users', 'crs_school_active_ins', 'insert', 'public.crs_school_ok()');
select public.crs_restrict('public.users', 'crs_school_active_upd', 'update', 'public.crs_school_ok()');
select public.crs_restrict('public.users', 'crs_school_active_del', 'delete', 'public.crs_school_ok()');
select public.crs_restrict('public.schools', 'crs_school_active_upd', 'update', 'public.crs_school_ok()');
select public.crs_restrict('storage.objects', 'crs_school_active', 'all', 'public.crs_school_ok()');

-- Only a Super Admin can change a school's status or lift a suspension.
create or replace function public.crs_status_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') and coalesce(public.crs_role(), '') <> 'super_admin' then
    if tg_table_name = 'schools' then
      if new.status is distinct from old.status then raise exception 'Only a Super Admin can change school status'; end if;
    elsif old.status = 'suspended' and new.status is distinct from old.status then
      raise exception 'Only a Super Admin can lift a suspension';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists crs_status_guard on public.schools;
create trigger crs_status_guard before update on public.schools for each row execute function public.crs_status_guard();
drop trigger if exists crs_status_guard on public.subscriptions;
create trigger crs_status_guard before update on public.subscriptions for each row execute function public.crs_status_guard();

-- Parents: own account only, and positions for their own children only.
select public.crs_restrict('public.users', 'crs_parent_sel', 'select',
  'coalesce(public.crs_role(), '''') <> ''parent'' or lower(email) = lower(auth.jwt() ->> ''email'')');
select public.crs_restrict('public.student_positions', 'crs_parent_sel', 'select',
  'coalesce(public.crs_role(), '''') <> ''parent'' or exists (select 1 from public.students s
     where s.id = student_positions.student_id and lower(s.parent_email) = lower(auth.jwt() ->> ''email''))');
-- Parents can open only their own children's photos.
select public.crs_restrict('storage.objects', 'crs_parent_photo_sel', 'select',
  'bucket_id <> ''student-photos'' or coalesce(public.crs_role(), '''') <> ''parent'' or exists (select 1 from public.students s
     where lower(s.parent_email) = lower(auth.jwt() ->> ''email'') and position(''/student-photos/'' || objects.name in s.photo_url) > 0)');

-- Certificate check by QR code: returns only the one certificate asked for.
create or replace function public.verify_certificate(p_token uuid)
returns table (certificate_number text, certificate_type text, academic_year text, date_issued date,
               status text, student_name text, student_admission_no text, school_name text)
language sql stable security definer set search_path = public as $$
  select c.certificate_number::text, c.certificate_type::text, c.academic_year::text, c.date_issued::date,
         c.status::text, s.full_name::text, s.admission_no::text, sc.name::text
  from public.certificates c
  join public.students s on s.id = c.student_id
  join public.schools sc on sc.id = c.school_id
  where c.qr_token = p_token
$$;
revoke all on function public.verify_certificate(uuid) from public;
grant execute on function public.verify_certificate(uuid) to anon, authenticated;
commit;
