-- Plan limits, enforced where every screen and request passes: the database.
-- Existing rows are never touched; only going further over a limit is refused.
--   Students: those with status 'active'.
--   Staff accounts: sign-in accounts other than parents that are not suspended or disabled.
--   Admin accounts: Bronze allows one; Silver and Gold have no set number.

alter table public.subscription_plans add column if not exists admin_limit int not null default 999999;
update public.subscription_plans set admin_limit = 1 where key = 'bronze';

create or replace function public.crs_student_limit()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare v_limit int; v_count int;
begin
  if coalesce(new.status, 'active') <> 'active' then return new; end if;
  if tg_op = 'UPDATE' and new.school_id = old.school_id and coalesce(old.status, 'active') = 'active' then
    return new;
  end if;
  -- Locking the school's subscription makes simultaneous additions wait their turn.
  select student_limit into v_limit from public.subscriptions where school_id = new.school_id for update;
  if v_limit is null then return new; end if;
  select count(*) into v_count from public.students
   where school_id = new.school_id and coalesce(status, 'active') = 'active' and id <> new.id;
  if v_count >= v_limit then
    raise exception 'Your plan allows % active students and you have reached that number. Upgrade your plan to add more.', v_limit;
  end if;
  return new;
end $$;

drop trigger if exists crs_student_limit on public.students;
create trigger crs_student_limit before insert or update of status, school_id on public.students
  for each row execute function public.crs_student_limit();

create or replace function public.crs_account_limit()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_staff_limit int; v_admin_limit int; v_count int;
  v_was_counted boolean := false;
begin
  if new.school_id is null or new.role in ('parent', 'super_admin')
     or coalesce(new.status, 'active') in ('suspended', 'disabled') then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    v_was_counted := old.school_id = new.school_id and old.role not in ('parent', 'super_admin')
                     and coalesce(old.status, 'active') not in ('suspended', 'disabled');
    if v_was_counted and (old.role = new.role or new.role <> 'admin') then return new; end if;
  end if;

  select s.staff_limit, p.admin_limit into v_staff_limit, v_admin_limit
    from public.subscriptions s
    left join public.subscription_plans p on p.key = s.plan
   where s.school_id = new.school_id
     for update of s;
  if v_staff_limit is null then return new; end if;

  if not v_was_counted then
    select count(*) into v_count from public.users
     where school_id = new.school_id and role not in ('parent', 'super_admin')
       and coalesce(status, 'active') not in ('suspended', 'disabled') and id <> new.id;
    if v_count >= v_staff_limit then
      raise exception 'Your plan allows % staff accounts and you have reached that number. Upgrade your plan to add more.', v_staff_limit;
    end if;
  end if;

  if new.role = 'admin' then
    select count(*) into v_count from public.users
     where school_id = new.school_id and role = 'admin'
       and coalesce(status, 'active') not in ('suspended', 'disabled') and id <> new.id;
    if v_count >= coalesce(v_admin_limit, 999999) then
      raise exception 'Your plan allows % admin account. Upgrade your plan to add another administrator.', v_admin_limit;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists crs_account_limit on public.users;
create trigger crs_account_limit before insert or update of role, status, school_id on public.users
  for each row execute function public.crs_account_limit();
