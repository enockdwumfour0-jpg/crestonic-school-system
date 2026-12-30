-- Files move to Cloudflare R2. public.stored_files lists what is there and carries the
-- same access rules as storage.objects, so the database still decides who may see or
-- change a file and how much each school may store.
-- The rules are copied once: a later change to a storage.objects policy must be made here too.
set search_path = public;

create table if not exists public.stored_files (
  bucket_id  text not null,
  name       text not null,
  owner_id   text,
  metadata   jsonb not null default '{}',
  created_at timestamptz not null default now(),
  primary key (bucket_id, name)
);
alter table public.stored_files enable row level security;
revoke all on public.stored_files from anon;
grant select, insert, update, delete on public.stored_files to authenticated;
grant all on public.stored_files to service_role;

do $$
declare p record; s text;
begin
  for p in select * from pg_policies where schemaname = 'storage' and tablename = 'objects' loop
    execute format('drop policy if exists %I on public.stored_files', p.policyname);
    s := format('create policy %I on public.stored_files as %s for %s to %s',
                p.policyname, p.permissive, p.cmd, array_to_string(p.roles, ', '));
    if p.qual is not null then s := s || ' using (' || replace(p.qual, 'objects.name', 'stored_files.name') || ')'; end if;
    if p.with_check is not null then s := s || ' with check (' || replace(p.with_check, 'objects.name', 'stored_files.name') || ')'; end if;
    execute s;
  end loop;
end $$;

-- Only the `files` function may write, so nobody can change a size or drop a row to
-- get round the limit. It sends a secret only the service role can read.
create table if not exists public.crs_files_secret (key text not null);
alter table public.crs_files_secret enable row level security;
revoke all on public.crs_files_secret from anon, authenticated;
grant select on public.crs_files_secret to service_role;
insert into public.crs_files_secret
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
  where not exists (select 1 from public.crs_files_secret);

create or replace function public.crs_files_writer() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-crs-files'
                  = (select key from public.crs_files_secret limit 1), false)
$$;

drop policy if exists crs_writer_ins on public.stored_files;
drop policy if exists crs_writer_upd on public.stored_files;
drop policy if exists crs_writer_del on public.stored_files;
create policy crs_writer_ins on public.stored_files as restrictive for insert with check (public.crs_files_writer());
create policy crs_writer_upd on public.stored_files as restrictive for update using (public.crs_files_writer()) with check (public.crs_files_writer());
create policy crs_writer_del on public.stored_files as restrictive for delete using (public.crs_files_writer());

-- Every file once, wherever it lives (originals stay in Supabase after the move).
create or replace function public.crs_all_files() returns table(bucket_id text, name text, bytes bigint)
language sql stable security definer set search_path = '' as $$
  select f.bucket_id, f.name, coalesce((f.metadata->>'size')::bigint, 0) from public.stored_files f
  union all
  select o.bucket_id, o.name, coalesce((o.metadata->>'size')::bigint, 0) from storage.objects o
   where not exists (select 1 from public.stored_files f where f.bucket_id = o.bucket_id and f.name = o.name)
$$;
revoke execute on function public.crs_all_files() from public, anon, authenticated;

-- Files still waiting to be copied to R2.
create or replace function public.crs_files_pending()
returns table(bucket_id text, name text, owner_id text, metadata jsonb)
language sql stable security definer set search_path = '' as $$
  select o.bucket_id, o.name, o.owner_id, o.metadata from storage.objects o
   where o.bucket_id in ('branding', 'profile-photos', 'student-photos', 'student-documents', 'payment-proofs')
     and not exists (select 1 from public.stored_files f where f.bucket_id = o.bucket_id and f.name = o.name)
   order by o.bucket_id, o.name
$$;
revoke execute on function public.crs_files_pending() from public, anon, authenticated;
grant execute on function public.crs_files_pending() to service_role;

create or replace function public.crs_storage_ok(p_bucket text, p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  -- File paths start with the school id. An upload is allowed only if the largest
  -- file this bucket accepts would still fit, because the size is not yet known.
  select coalesce((
    select (select coalesce(sum(f.bytes), 0) from public.crs_all_files() f
             where f.name like s.school_id::text || '/%')
           + coalesce((select b.file_size_limit from storage.buckets b where b.id = p_bucket), 8388608)
           <= coalesce(s.storage_limit_mb, 500)::bigint * 1048576
      from public.subscriptions s
     where s.school_id::text = split_part(p_name, '/', 1)
  ), true);
$$;

create or replace function public.get_platform_storage_totals()
returns table(bucket_id text, total_bytes bigint)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_calling_super_admin() then raise exception 'Not authorized'; end if;
  return query
  select f.bucket_id, coalesce(sum(f.bytes), 0)::bigint from public.crs_all_files() f group by f.bucket_id;
end $$;

create or replace function public.get_school_storage_usage(p_school_id uuid)
returns table(bucket_id text, total_bytes bigint, file_count bigint)
language plpgsql security definer set search_path = public as $$
begin
  if not (
    public.is_calling_super_admin()
    or p_school_id in (select school_id from public.users where email = auth.jwt()->>'email')
  ) then raise exception 'Not authorized'; end if;
  return query
  select f.bucket_id, coalesce(sum(f.bytes), 0)::bigint, count(*)
  from public.crs_all_files() f
  where f.name like p_school_id::text || '/%'
  group by f.bucket_id;
end $$;
