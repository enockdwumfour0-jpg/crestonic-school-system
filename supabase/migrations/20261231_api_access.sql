-- API access (Gold): read-only keys, one school each. Apply after 20261231_campuses.sql,
-- then deploy the `api` function with verify_jwt off (it checks the key itself).
-- Only a hash of each key is stored, so a key is shown once and can never be read back.
create table if not exists public.api_keys (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  name         text not null check (btrim(name) <> '' and length(name) <= 60),
  prefix       text not null,
  key_hash     text not null unique,
  scopes       text[] not null check (cardinality(scopes) > 0 and scopes <@ array['students', 'attendance', 'fees', 'results']),
  created_by   text,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);
create table if not exists public.api_requests (
  id         bigint generated always as identity primary key,
  key_id     uuid not null references public.api_keys(id) on delete cascade,
  school_id  uuid not null,
  resource   text not null,
  status     integer not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_api_requests_key on public.api_requests (key_id, created_at);
alter table public.api_keys enable row level security;
alter table public.api_requests enable row level security;
revoke all on public.api_keys, public.api_requests from anon, authenticated;   -- functions only
grant select on public.api_keys to service_role;

-- Checks one request and records it. 60 requests a minute for each key.
create or replace function public.crs_api_request(p_hash text, p_resource text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k public.api_keys; v_status integer := 200;
begin
  select * into k from public.api_keys where key_hash = p_hash and revoked_at is null for update;
  if not found then return jsonb_build_object('status', 401); end if;

  if (select count(*) from public.api_requests where key_id = k.id and created_at > now() - interval '1 minute') >= 60 then
    return jsonb_build_object('status', 429);
  end if;
  if not exists (select 1 from public.schools s join public.subscriptions b on b.school_id = s.id
                  where s.id = k.school_id and coalesce(s.status, 'active') = 'active'
                    and b.plan = 'gold' and b.status in ('active', 'trial')) then
    v_status := 402;
  elsif not (p_resource = any (k.scopes)) then
    v_status := 403;
  end if;

  insert into public.api_requests (key_id, school_id, resource, status)
  values (k.id, k.school_id, left(p_resource, 40), v_status);
  update public.api_keys set last_used_at = now() where id = k.id;
  delete from public.api_requests where key_id = k.id and created_at < now() - interval '90 days';
  return jsonb_build_object('status', v_status, 'school_id', k.school_id);
end $$;
revoke execute on function public.crs_api_request(text, text) from public, anon, authenticated;
grant execute on function public.crs_api_request(text, text) to service_role;

create or replace function public.crs_api_info() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not public.crs_is_head_admin() then null else jsonb_build_object(
    'enabled', exists (select 1 from public.subscriptions where school_id = public.get_my_school_id_by_email() and plan = 'gold'),
    'keys', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name, 'prefix', k.prefix, 'scopes', k.scopes,
        'created_at', k.created_at, 'last_used_at', k.last_used_at,
        'today', (select count(*) from public.api_requests r where r.key_id = k.id and r.created_at >= current_date))
        order by k.created_at desc)
      from public.api_keys k where k.school_id = public.get_my_school_id_by_email() and k.revoked_at is null), '[]')) end
$$;

create or replace function public.crs_api_create_key(p_name text, p_scopes text[]) returns text
language plpgsql security definer set search_path = public as $$
declare v_school uuid := public.get_my_school_id_by_email(); v_key text;
begin
  if not public.crs_is_head_admin() then raise exception 'Only the head administrator can manage API keys.'; end if;
  if not exists (select 1 from public.subscriptions where school_id = v_school and plan = 'gold'
                   and status in ('active', 'trial')) then
    raise exception 'API access is part of the Gold plan.';
  end if;
  if (select count(*) from public.api_keys where school_id = v_school and revoked_at is null) >= 5 then
    raise exception 'A school can have five keys. Revoke one first.';
  end if;
  v_key := 'crs_live_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.api_keys (school_id, name, prefix, key_hash, scopes, created_by)
  values (v_school, btrim(p_name), left(v_key, 14), encode(sha256(convert_to(v_key, 'UTF8')), 'hex'),
          p_scopes, auth.jwt() ->> 'email');
  return v_key;
end $$;

create or replace function public.crs_api_revoke_key(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.crs_is_head_admin() then raise exception 'Only the head administrator can manage API keys.'; end if;
  update public.api_keys set revoked_at = now()
   where id = p_id and school_id = public.get_my_school_id_by_email() and revoked_at is null;
  if not found then raise exception 'That key was not found.'; end if;
end $$;

revoke execute on function public.crs_api_info(), public.crs_api_create_key(text, text[]), public.crs_api_revoke_key(uuid) from public, anon;
grant execute on function public.crs_api_info(), public.crs_api_create_key(text, text[]), public.crs_api_revoke_key(uuid) to authenticated;
