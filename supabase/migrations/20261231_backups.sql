-- Nightly backup of the public tables to private Cloudflare R2 storage.
-- Apply, then deploy the `backup` function with verify_jwt off (it checks access itself).
create extension if not exists pg_cron;
create extension if not exists pg_net;

create table if not exists public.crs_backups (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  status     text not null check (status in ('ok', 'failed')),
  file_name  text,
  bytes      bigint,
  row_count  bigint,
  error      text
);
alter table public.crs_backups enable row level security;
revoke all on public.crs_backups from anon, authenticated;
grant select on public.crs_backups to authenticated;
grant all on public.crs_backups to service_role;
drop policy if exists crs_backups_read on public.crs_backups;
create policy crs_backups_read on public.crs_backups for select to authenticated using (public.is_calling_super_admin());

-- The nightly job proves who it is with this value. Only the database and the function can read it.
create table if not exists public.crs_backup_secret (key text not null);
alter table public.crs_backup_secret enable row level security;
revoke all on public.crs_backup_secret from anon, authenticated;
grant select on public.crs_backup_secret to service_role;
insert into public.crs_backup_secret
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
  where not exists (select 1 from public.crs_backup_secret);

-- Every table as one JSON document. STABLE makes all the reads see the same moment.
create or replace function public.crs_backup_snapshot() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare t text; rows jsonb; result jsonb := '{}';
begin
  for t in select tablename from pg_catalog.pg_tables where schemaname = 'public'
    and tablename not in ('crs_backups', 'crs_backup_secret', 'crs_files_secret', 'crs_phone_otps')
  loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from public.%I x', t) into rows;
    result := result || jsonb_build_object(t, rows);
  end loop;
  return result;
end $$;
revoke execute on function public.crs_backup_snapshot() from public, anon, authenticated;
grant execute on function public.crs_backup_snapshot() to service_role;

-- 00:30 Ghana time every night.
select cron.schedule('crs-nightly-backup', '30 0 * * *', $job$
  select net.http_post(
    url := 'https://tckdojmoiosdwmawaoed.supabase.co/functions/v1/backup',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-crs-backup', (select key from public.crs_backup_secret limit 1)),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000)
$job$);

-- Every plan now gets the same nightly backup, so the plan lists must say so.
update public.subscription_plans
   set features = replace(replace(features::text, 'Weekly Cloud Backup', 'Daily Cloud Backup'),
                          'Real-Time Cloud Backup', 'Daily Cloud Backup')::jsonb;
