-- Removes everything added by 20261224_phase1_foundation.sql (columns are kept).
begin;
do $$ declare r record; begin
  for r in select schemaname, tablename, policyname from pg_policies where policyname like 'crs\_%' loop
    execute format('drop policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
  for r in select t.tgname, t.tgrelid::regclass as tbl from pg_trigger t where t.tgname like 'crs\_%' and not t.tgisinternal loop
    execute format('drop trigger %I on %s', r.tgname, r.tbl);
  end loop;
end $$;
drop function if exists public.crs_audit_stamp(), public.crs_fee_guard(),
  public.crs_user_guard(), public.crs_subscription_guard(), public.crs_clean_school_name(),
  public.crs_clean_user_name(), public.crs_restrict(regclass, text, text, text),
  public.crs_perm(text), public.crs_role(), public.crs_school();
alter table public.audit_logs drop constraint if exists crs_audit_school_fk;
alter table public.audit_logs add constraint audit_logs_school_id_fkey
  foreign key (school_id) references public.schools(id) on delete cascade not valid;
commit;
