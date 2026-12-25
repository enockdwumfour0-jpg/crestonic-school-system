-- Crestonic Phase 1: audit logs, accountant permissions, account and billing
-- protection, storage isolation. Safe to run more than once.
-- It only narrows access (restrictive policies and guard triggers) except for
-- two audit_logs policies that let entries be written and Super Admins read them.
-- Run supabase/diagnostics.sql first. To undo: supabase/rollback_phase1.sql.
begin;

-- ---------------------------------------------------------------- helpers
create or replace function public.crs_role() returns text
language sql stable security definer set search_path = public as $$
  select u.role::text from public.users u
  where lower(u.email) = lower(auth.jwt() ->> 'email') limit 1
$$;

create or replace function public.crs_school() returns text
language sql stable security definer set search_path = public as $$
  select u.school_id::text from public.users u
  where lower(u.email) = lower(auth.jwt() ->> 'email') limit 1
$$;

-- Accountant permissions default to allowed unless explicitly set to false.
create or replace function public.crs_perm(key text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select coalesce(to_jsonb(u) -> 'permissions' ->> key, 'true') <> 'false'
    from public.users u
    where lower(u.email) = lower(auth.jwt() ->> 'email') limit 1), false)
$$;

-- Adds one restrictive policy, only where the table exists.
create or replace function public.crs_restrict(tbl regclass, pname text, cmd text, expr text)
returns void language plpgsql as $$
begin
  execute format('drop policy if exists %I on %s', pname, tbl);
  execute format('create policy %I on %s as restrictive for %s to public %s',
    pname, tbl, cmd,
    case cmd when 'insert' then format('with check (%s)', expr)
             when 'update' then format('using (%s) with check (%s)', expr, expr)
             else format('using (%s)', expr) end);
end $$;
revoke all on function public.crs_restrict(regclass, text, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- audit logs
alter table public.audit_logs
  add column if not exists module text,
  add column if not exists record_id text,
  add column if not exists status text default 'success',
  add column if not exists device_info text,
  add column if not exists previous_data jsonb,
  add column if not exists updated_data jsonb,
  add column if not exists reason text,
  add column if not exists details text;
alter table public.audit_logs alter column school_id drop not null;

-- The database, not the browser, decides who an entry is from.
create or replace function public.crs_audit_stamp() returns trigger
language plpgsql set search_path = public as $$
declare me record;
begin
  new.user_name := translate(left(coalesce(new.user_name, ''), 200), '<>', '');
  new.details   := translate(left(coalesce(new.details, ''), 4000), '<>', '');
  new.action    := translate(left(coalesce(new.action, ''), 120), '<>', '');
  if current_user = 'anon' then
    if new.action is distinct from 'Registration Email Sent' then
      new.action := 'Failed Login Attempt';
      new.status := 'failed';
    end if;
    new.user_role := 'unknown';
    new.school_id := null;
    new.created_at := now();
  elsif current_user = 'authenticated' then
    select * into me from public.users u
      where lower(u.email) = lower(auth.jwt() ->> 'email') limit 1;
    if not found then raise exception 'No user record for this session'; end if;
    new.user_name := translate(coalesce(to_jsonb(me) ->> 'full_name', me.email), '<>', '');
    new.user_role := me.role;
    if me.role <> 'super_admin' then new.school_id := me.school_id; end if;
    new.created_at := now();
  end if;
  return new;
end $$;
drop trigger if exists crs_audit_stamp on public.audit_logs;
create trigger crs_audit_stamp before insert on public.audit_logs
  for each row execute function public.crs_audit_stamp();

alter table public.audit_logs enable row level security;
drop policy if exists crs_audit_insert on public.audit_logs;
create policy crs_audit_insert on public.audit_logs for insert to authenticated
  with check (public.crs_role() = 'super_admin' or school_id::text = public.crs_school());
drop policy if exists crs_audit_super_read on public.audit_logs;
create policy crs_audit_super_read on public.audit_logs for select to authenticated
  using (public.crs_role() = 'super_admin');
select public.crs_restrict('public.audit_logs', 'crs_audit_no_update', 'update', 'false');
select public.crs_restrict('public.audit_logs', 'crs_audit_no_delete', 'delete', 'false');
grant select, insert on public.audit_logs to authenticated;

-- Deleting a school must not erase its audit history.
alter table public.audit_logs drop constraint if exists audit_logs_school_id_fkey;
alter table public.audit_logs drop constraint if exists crs_audit_school_fk;
alter table public.audit_logs add constraint crs_audit_school_fk
  foreign key (school_id) references public.schools(id) on delete set null not valid;
create index if not exists crs_audit_created_idx on public.audit_logs (created_at desc);

-- ---------------------------------------------------------------- accountant scope
do $$
declare t text;
  not_acct constant text := 'coalesce(public.crs_role(), '''') <> ''accountant''';
begin
  -- No writes at all outside finance.
  foreach t in array array['results','attendance','teachers','staff','students','admissions',
    'school_branding','schools','teacher_classes','teacher_subjects','academic_stages',
    'school_classes','grading_config','assessment_config','certificates','certificate_types',
    'certificate_templates','result_comments','result_locks','student_positions',
    'student_documents','promotion_history','fee_structures'] loop
    if to_regclass('public.' || t) is not null then
      perform public.crs_restrict(('public.' || t)::regclass, 'crs_acct_ins', 'insert', not_acct);
      perform public.crs_restrict(('public.' || t)::regclass, 'crs_acct_upd', 'update', not_acct);
      perform public.crs_restrict(('public.' || t)::regclass, 'crs_acct_del', 'delete', not_acct);
    end if;
  end loop;
  -- No reading academic records.
  foreach t in array array['results','attendance','result_comments','student_positions','student_documents'] loop
    if to_regclass('public.' || t) is not null then
      perform public.crs_restrict(('public.' || t)::regclass, 'crs_acct_sel', 'select', not_acct);
    end if;
  end loop;

  if to_regclass('public.fees') is not null then
    perform public.crs_restrict('public.fees', 'crs_acct_sel', 'select', not_acct || ' or public.crs_perm(''view_fees'')');
    perform public.crs_restrict('public.fees', 'crs_acct_ins', 'insert', not_acct || ' or public.crs_perm(''record_payments'')');
    perform public.crs_restrict('public.fees', 'crs_acct_upd', 'update', not_acct || ' or public.crs_perm(''edit_payments'') or public.crs_perm(''print_receipts'')');
    perform public.crs_restrict('public.fees', 'crs_acct_del', 'delete', not_acct || ' or public.crs_perm(''delete_payments'')');
  end if;
  if to_regclass('public.fee_categories') is not null then
    perform public.crs_restrict('public.fee_categories', 'crs_acct_ins', 'insert', not_acct || ' or public.crs_perm(''manage_fee_categories'')');
    perform public.crs_restrict('public.fee_categories', 'crs_acct_upd', 'update', not_acct || ' or public.crs_perm(''manage_fee_categories'')');
    perform public.crs_restrict('public.fee_categories', 'crs_acct_del', 'delete', not_acct);
  end if;

  perform public.crs_restrict('public.users', 'crs_acct_ins', 'insert', not_acct);
  perform public.crs_restrict('public.users', 'crs_acct_upd', 'update', not_acct || ' or lower(email) = lower(auth.jwt() ->> ''email'')');
  perform public.crs_restrict('public.users', 'crs_acct_del', 'delete', not_acct);
end $$;

-- Printing a receipt bumps reprint_count; that alone must not allow editing.
do $$ begin
  if to_regclass('public.fees') is null then return; end if;
  create or replace function public.crs_fee_guard() returns trigger
  language plpgsql set search_path = public as $f$
  begin
    if current_user = 'authenticated' and public.crs_role() = 'accountant'
       and not public.crs_perm('edit_payments')
       and (to_jsonb(new) - 'reprint_count' - 'updated_at') is distinct from (to_jsonb(old) - 'reprint_count' - 'updated_at') then
      raise exception 'You do not have permission to edit payments';
    end if;
    return new;
  end $f$;
  drop trigger if exists crs_fee_guard on public.fees;
  create trigger crs_fee_guard before update on public.fees
    for each row execute function public.crs_fee_guard();
end $$;

-- ---------------------------------------------------------------- parent and teacher scope
-- Several existing policies give every user in a school full access. Narrow them.
do $$
declare t text;
  role constant text := 'coalesce(public.crs_role(), '''')';
begin
  -- Parents never write school records.
  foreach t in array array['results','attendance','result_comments','student_positions','certificates',
    'certificate_types','students','teachers','staff','fees','schools','school_branding'] loop
    if to_regclass('public.' || t) is not null then
      perform public.crs_restrict(('public.' || t)::regclass, 'crs_parent_ins', 'insert', role || ' <> ''parent''');
      perform public.crs_restrict(('public.' || t)::regclass, 'crs_parent_upd', 'update', role || ' <> ''parent''');
      perform public.crs_restrict(('public.' || t)::regclass, 'crs_parent_del', 'delete', role || ' <> ''parent''');
    end if;
  end loop;
  -- Set up by the School Administrator only (teachers cannot assign themselves classes).
  foreach t in array array['teacher_classes','teacher_subjects','grading_config','assessment_config',
    'school_classes','academic_stages','certificate_templates','result_locks','promotion_history'] loop
    if to_regclass('public.' || t) is not null then
      perform public.crs_restrict(('public.' || t)::regclass, 'crs_admin_ins', 'insert', role || ' in (''admin'',''super_admin'')');
      perform public.crs_restrict(('public.' || t)::regclass, 'crs_admin_upd', 'update', role || ' in (''admin'',''super_admin'')');
      perform public.crs_restrict(('public.' || t)::regclass, 'crs_admin_del', 'delete', role || ' in (''admin'',''super_admin'')');
    end if;
  end loop;
  perform public.crs_restrict('public.users', 'crs_admin_del', 'delete', role || ' in (''admin'',''super_admin'')');
  perform public.crs_restrict('public.audit_logs', 'crs_parent_sel', 'select', role || ' <> ''parent''');
  if to_regclass('public.subscription_history') is not null then
    perform public.crs_restrict('public.subscription_history', 'crs_admin_ins', 'insert',
      role || ' = ''super_admin'' or (' || role || ' = ''admin'' and school_id::text = public.crs_school())');
  end if;
end $$;

-- Payment records: only Super Admin or the server may set the settlement account.
do $$ declare c text;
begin
  if to_regclass('public.school_payment_accounts') is not null then
    foreach c in array array['insert','update','delete'] loop
      perform public.crs_restrict('public.school_payment_accounts', 'crs_super_' || left(c, 3), c,
        'coalesce(public.crs_role(), '''') = ''super_admin''');
    end loop;
  end if;
  if to_regclass('public.payment_proofs') is not null then
    -- A parent submits a proof for review; they cannot submit it already approved.
    perform public.crs_restrict('public.payment_proofs', 'crs_proof_ins', 'insert',
      'status = ''pending'' and reviewed_by is null and reviewed_at is null and linked_fee_id is null
       and exists (select 1 from public.students s where s.id = payment_proofs.student_id and s.school_id = payment_proofs.school_id)');
  end if;
end $$;

-- Accountants with the permission may manage fee categories.
do $$ begin
  if to_regclass('public.fee_categories') is null then return; end if;
  drop policy if exists crs_acct_cat_ins on public.fee_categories;
  create policy crs_acct_cat_ins on public.fee_categories for insert to authenticated
    with check (school_id::text = public.crs_school() and public.crs_role() = 'accountant' and public.crs_perm('manage_fee_categories'));
  drop policy if exists crs_acct_cat_upd on public.fee_categories;
  create policy crs_acct_cat_upd on public.fee_categories for update to authenticated
    using (school_id::text = public.crs_school() and public.crs_role() = 'accountant' and public.crs_perm('manage_fee_categories'))
    with check (school_id::text = public.crs_school() and public.crs_role() = 'accountant' and public.crs_perm('manage_fee_categories'));
end $$;

-- ---------------------------------------------------------------- user accounts
-- Stops anyone promoting themselves, changing school or granting permissions.
create or replace function public.crs_user_guard() returns trigger
language plpgsql set search_path = public as $$
declare my_role text; my_school text; my_email text;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  my_role := public.crs_role();
  if my_role = 'super_admin' then return new; end if;
  my_school := public.crs_school();
  my_email := lower(auth.jwt() ->> 'email');

  if tg_op = 'INSERT' then
    if my_role is distinct from 'admin' or new.school_id::text is distinct from my_school
       or new.role = 'super_admin' then
      raise exception 'Not allowed to create this user';
    end if;
    return new;
  end if;

  if old.role = 'super_admin' or new.role = 'super_admin' then
    raise exception 'Not allowed to change a Super Admin';
  end if;
  if new.school_id is distinct from old.school_id then
    raise exception 'A user cannot be moved to another school';
  end if;
  if my_role = 'admin' and old.school_id::text = my_school then return new; end if;

  if lower(old.email) is distinct from my_email
     or new.email is distinct from old.email
     or new.role is distinct from old.role
     or (to_jsonb(new) -> 'permissions') is distinct from (to_jsonb(old) -> 'permissions')
     or (to_jsonb(new) -> 'position') is distinct from (to_jsonb(old) -> 'position')
     or (to_jsonb(new) -> 'is_class_teacher') is distinct from (to_jsonb(old) -> 'is_class_teacher')
     or ((to_jsonb(new) -> 'status') is distinct from (to_jsonb(old) -> 'status')
         and not (to_jsonb(old) ->> 'status' = 'pending' and to_jsonb(new) ->> 'status' = 'active'))
     or ((to_jsonb(new) -> 'is_active') is distinct from (to_jsonb(old) -> 'is_active')
         and to_jsonb(old) ->> 'status' is distinct from 'pending') then
    raise exception 'Only the School Administrator can change this';
  end if;
  return new;
end $$;
drop trigger if exists crs_user_guard on public.users;
create trigger crs_user_guard before insert or update on public.users
  for each row execute function public.crs_user_guard();

-- ---------------------------------------------------------------- subscriptions
-- Schools may start a trial, record storage use and cancel. Only Super Admin
-- or the server (after verifying payment) may change plan, status or dates.
create or replace function public.crs_subscription_guard() returns trigger
language plpgsql set search_path = public as $$
declare my_role text; skip text[] := array['storage_used_mb','storage_last_calculated_at','updated_at'];
begin
  if current_user not in ('authenticated', 'anon') or public.crs_role() = 'super_admin' then
    return coalesce(new, old);
  end if;
  my_role := public.crs_role();
  if tg_op = 'DELETE' then raise exception 'Not allowed'; end if;
  if new.school_id::text is distinct from public.crs_school() then raise exception 'Not allowed'; end if;
  if tg_op = 'INSERT' then
    if new.status <> 'trial' or new.plan <> 'bronze' or new.current_period_end > now() + interval '32 days' then
      raise exception 'Only a new trial can be started here';
    end if;
    return new;
  end if;
  if my_role = 'admin' and new.status = 'cancelled' then skip := skip || array['status','cancelled_at']; end if;
  if (to_jsonb(new) - skip) is distinct from (to_jsonb(old) - skip) then
    raise exception 'Subscription changes require a verified payment';
  end if;
  return new;
end $$;
drop trigger if exists crs_subscription_guard on public.subscriptions;
create trigger crs_subscription_guard before insert or update or delete on public.subscriptions
  for each row execute function public.crs_subscription_guard();

do $$ declare t text; c text;
begin
  foreach t in array array['subscription_payments','subscription_plans','platform_settings'] loop
    if to_regclass('public.' || t) is not null then
      foreach c in array array['insert','update','delete'] loop
        perform public.crs_restrict(('public.' || t)::regclass, 'crs_super_' || left(c, 3), c,
          'coalesce(public.crs_role(), '''') = ''super_admin''');
      end loop;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------- names
-- Names from the public registration form are shown to Super Admins.
create or replace function public.crs_clean_school_name() returns trigger language plpgsql as $$
begin new.name := translate(new.name, '<>', ''); return new; end $$;
drop trigger if exists crs_clean_name on public.schools;
create trigger crs_clean_name before insert or update on public.schools
  for each row execute function public.crs_clean_school_name();

create or replace function public.crs_clean_user_name() returns trigger language plpgsql as $$
begin new.full_name := translate(new.full_name, '<>', ''); return new; end $$;
drop trigger if exists crs_clean_name on public.users;
create trigger crs_clean_name before insert or update on public.users
  for each row execute function public.crs_clean_user_name();

-- ---------------------------------------------------------------- storage
-- Every object path starts with the school id; enforce it.
do $$
declare
  own constant text := 'public.crs_role() = ''super_admin'' or (storage.foldername(name))[1] = public.crs_school()';
  managed constant text := '(bucket_id not in (''branding'',''student-photos'',''student-documents'') or coalesce(public.crs_role(), '''') not in (''parent'',''accountant'',''teacher''))';
  w text;
begin
  if to_regclass('storage.objects') is null then return; end if;
  w := format('bucket_id not in (''branding'',''student-photos'',''profile-photos'',''student-documents'') or ((%s) and %s)', own, managed);
  perform public.crs_restrict('storage.objects', 'crs_files_ins', 'insert', w);
  perform public.crs_restrict('storage.objects', 'crs_files_upd', 'update', w);
  perform public.crs_restrict('storage.objects', 'crs_files_del', 'delete', w);
  -- Public file links keep working; this stops one school listing another's files.
  perform public.crs_restrict('storage.objects', 'crs_media_sel', 'select',
    format('bucket_id not in (''branding'',''student-photos'',''profile-photos'') or (%s)', own));
  -- A payment proof is visible to the finance staff and whoever uploaded it.
  perform public.crs_restrict('storage.objects', 'crs_proof_sel', 'select',
    'bucket_id <> ''payment-proofs'' or coalesce(public.crs_role(), '''') in (''admin'',''accountant'',''super_admin'') or owner_id = auth.uid()::text');
  perform public.crs_restrict('storage.objects', 'crs_docs_sel', 'select',
    format('bucket_id <> ''student-documents'' or ((%s) and coalesce(public.crs_role(), '''') not in (''parent'',''accountant''))', own));
end $$;

commit;
