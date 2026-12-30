-- A school can never store more than its allowance (subscriptions.storage_limit_mb).

create or replace function public.crs_storage_ok(p_bucket text, p_name text)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  -- File paths start with the school id. An upload is allowed only if the largest
  -- file this bucket accepts would still fit, because the size is not yet known.
  select coalesce((
    select (select coalesce(sum((o.metadata->>'size')::bigint), 0)
              from storage.objects o
             where o.name like s.school_id::text || '/%')
           + coalesce((select b.file_size_limit from storage.buckets b where b.id = p_bucket), 8388608)
           <= coalesce(s.storage_limit_mb, 500)::bigint * 1048576
      from public.subscriptions s
     where s.school_id::text = split_part(p_name, '/', 1)
  ), true);
$$;

revoke all on function public.crs_storage_ok(text, text) from public;
grant execute on function public.crs_storage_ok(text, text) to authenticated, anon;

drop policy if exists crs_storage_quota_ins on storage.objects;
create policy crs_storage_quota_ins on storage.objects as restrictive for insert
  with check (public.crs_storage_ok(bucket_id, name));

drop policy if exists crs_storage_quota_upd on storage.objects;
create policy crs_storage_quota_upd on storage.objects as restrictive for update
  using (true)
  with check (public.crs_storage_ok(bucket_id, name));

-- Changing plan changes the allowance. Without this an upgraded school kept the old one.
create or replace function public.crs_plan_storage()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.plan is distinct from old.plan then
    new.storage_limit_mb := coalesce(
      (select p.storage_limit_mb from public.subscription_plans p where p.key = new.plan),
      new.storage_limit_mb);
  end if;
  return new;
end $$;

-- Named to run after the subscription guard.
drop trigger if exists crs_zz_plan_storage on public.subscriptions;
create trigger crs_zz_plan_storage before update on public.subscriptions
  for each row execute function public.crs_plan_storage();
