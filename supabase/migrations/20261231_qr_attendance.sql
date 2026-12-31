-- QR attendance (Gold plan). Apply before merging: the class register now saves with
-- ON CONFLICT (student_id, date).
alter table public.attendance add column if not exists source text not null default 'register';
alter table public.attendance add column if not exists arrived_at timestamptz;
create unique index if not exists attendance_student_date_key on public.attendance (student_id, date);
alter table public.schools add column if not exists late_after time;

create or replace function public.crs_qr_attendance_info() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'enabled', coalesce(b.plan = 'gold', false),
    'late_after', to_char(s.late_after, 'HH24:MI'))
  from public.schools s
  left join public.subscriptions b on b.school_id = s.id
  where s.id = public.get_my_school_id_by_email()
$$;

create or replace function public.crs_set_late_after(p_time time) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.get_my_role_by_email() is distinct from 'admin' or not public.crs_school_ok() then
    raise exception 'Only a school administrator can change this.';
  end if;
  update public.schools set late_after = p_time where id = public.get_my_school_id_by_email();
end $$;

-- One scan. Admins, and teachers who see all classes, can scan anyone in their school
-- (the gate). Other teachers can scan their own classes. Ghana time is UTC.
create or replace function public.crs_scan_attendance(p_student_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_school uuid := public.get_my_school_id_by_email();
  v_role text := public.get_my_role_by_email();
  s record; a record; v_status text; v_late time;
  v_now timestamptz := now();
  v_day date := (now() at time zone 'Africa/Accra')::date;
begin
  if v_school is null or v_role is null or v_role not in ('admin', 'teacher') or not public.crs_school_ok() then
    raise exception 'You are not allowed to take attendance.';
  end if;
  if not exists (select 1 from public.subscriptions where school_id = v_school and plan = 'gold'
                   and status in ('active', 'trial')) then
    raise exception 'QR attendance is part of the Gold plan.';
  end if;
  if v_role = 'teacher' and not (public.caller_has_permission('mark_attendance')
                                 or public.caller_has_permission('edit_attendance')) then
    raise exception 'You do not have permission to take attendance.';
  end if;

  select id, full_name, class, photo_url, status into s from public.students
   where id = p_student_id and school_id = v_school;
  if not found then raise exception 'This card does not belong to a student of your school.'; end if;
  if coalesce(s.status, 'active') <> 'active' then raise exception '% is no longer an active student.', s.full_name; end if;
  if v_role = 'teacher' and not public.caller_has_permission('view_all_classes')
     and not public.teacher_has_class(s.class) then
    raise exception '% is in %, which is not one of your classes.', s.full_name, s.class;
  end if;

  select late_after into v_late from public.schools where id = v_school;
  v_status := case when v_late is not null and (v_now at time zone 'Africa/Accra')::time > v_late
                   then 'late' else 'present' end;

  -- A first scan records the arrival. It corrects an "absent" mark but leaves a
  -- late or excused mark that staff entered.
  insert into public.attendance as t (school_id, student_id, date, status, source, arrived_at)
  values (v_school, s.id, v_day, v_status, 'qr', v_now)
  on conflict (student_id, date) do update
    set arrived_at = excluded.arrived_at, source = 'qr',
        status = case when t.status in ('late', 'excused') then t.status else excluded.status end
    where t.arrived_at is null
  returning status, arrived_at into a;

  if not found then
    select status, arrived_at into a from public.attendance where student_id = s.id and date = v_day;
    return jsonb_build_object('name', s.full_name, 'class', s.class, 'photo_url', s.photo_url,
      'status', a.status, 'arrived_at', a.arrived_at, 'repeat', true);
  end if;
  return jsonb_build_object('name', s.full_name, 'class', s.class, 'photo_url', s.photo_url,
    'status', a.status, 'arrived_at', a.arrived_at, 'repeat', false);
end $$;

revoke execute on function public.crs_qr_attendance_info(), public.crs_set_late_after(time),
  public.crs_scan_attendance(uuid) from public, anon;
grant execute on function public.crs_qr_attendance_info(), public.crs_set_late_after(time),
  public.crs_scan_attendance(uuid) to authenticated;
