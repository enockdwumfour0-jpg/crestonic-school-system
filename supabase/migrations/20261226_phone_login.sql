-- Phone sign-in by one-time code. Only the phone-login function touches this.
begin;

create table if not exists public.crs_phone_otps (
  id uuid primary key default gen_random_uuid(),
  phone text not null,
  ip text,
  email text,          -- null when the number is not registered
  code_hash text,
  attempts int not null default 0,
  used_at timestamptz,
  expires_at timestamptz not null default now() + interval '5 minutes',
  created_at timestamptz not null default now()
);
create index if not exists crs_phone_otps_phone_idx on public.crs_phone_otps (phone, created_at desc);
create index if not exists crs_phone_otps_ip_idx on public.crs_phone_otps (ip, created_at desc);
alter table public.crs_phone_otps enable row level security;
revoke all on public.crs_phone_otps from anon, authenticated;

-- 024 123 4567, 233241234567 and +233241234567 are the same number.
create or replace function public.crs_norm_phone(p text) returns text
language sql immutable set search_path = public as $$
  select case
    when d ~ '^0\d{9}$' then '+233' || substr(d, 2)
    when d ~ '^233\d{9}$' then '+' || d
    when d ~ '^\+\d{8,15}$' then d
  end
  from (select regexp_replace(coalesce(p, ''), '[\s().-]', '', 'g') as d) x
$$;

-- Records a code request, applies the limits and says who it is for.
create or replace function public.crs_phone_otp_start(p_phone text, p_ip text, p_code_hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_count int; v_user record;
begin
  perform pg_advisory_xact_lock(hashtext(p_phone));
  delete from crs_phone_otps where created_at < now() - interval '2 days';
  if exists (select 1 from crs_phone_otps where phone = p_phone and created_at > now() - interval '60 seconds')
     or (select count(*) from crs_phone_otps where phone = p_phone and created_at > now() - interval '1 hour') >= 5
     or (select count(*) from crs_phone_otps where ip = p_ip and created_at > now() - interval '1 hour') >= 20
     or (select count(*) from crs_phone_otps where created_at > now() - interval '1 day') >= 500 then
    return jsonb_build_object('status', 'rate_limited');
  end if;

  select count(*) into v_count from users where crs_norm_phone(phone) = p_phone;
  if v_count <> 1 then
    insert into crs_phone_otps (phone, ip) values (p_phone, p_ip);
    return jsonb_build_object('status', case when v_count = 0 then 'not_registered' else 'shared' end);
  end if;
  select email, status, is_active into v_user from users where crs_norm_phone(phone) = p_phone;
  if v_user.status in ('suspended', 'disabled') or (v_user.status is null and v_user.is_active = false) then
    insert into crs_phone_otps (phone, ip) values (p_phone, p_ip);
    return jsonb_build_object('status', 'blocked');
  end if;

  -- Only the newest code works.
  update crs_phone_otps set used_at = now() where phone = p_phone and used_at is null;
  insert into crs_phone_otps (phone, ip, email, code_hash) values (p_phone, p_ip, lower(v_user.email), p_code_hash);
  return jsonb_build_object('status', 'ok');
end $$;

-- Five tries per code, one use.
create or replace function public.crs_phone_otp_check(p_phone text, p_code_hash text)
returns text language plpgsql security definer set search_path = public as $$
declare r record;
begin
  select * into r from crs_phone_otps
   where phone = p_phone and code_hash is not null and used_at is null and expires_at > now()
   order by created_at desc limit 1 for update;
  if not found or r.attempts >= 5 then return null; end if;
  if r.code_hash is distinct from p_code_hash then
    update crs_phone_otps set attempts = attempts + 1 where id = r.id;
    return null;
  end if;
  update crs_phone_otps set used_at = now() where id = r.id;
  return r.email;
end $$;

revoke all on function public.crs_phone_otp_start(text, text, text) from public, anon, authenticated;
revoke all on function public.crs_phone_otp_check(text, text) from public, anon, authenticated;
grant execute on function public.crs_phone_otp_start(text, text, text) to service_role;
grant execute on function public.crs_phone_otp_check(text, text) to service_role;

-- A phone number can now sign someone in, so users may not change their own.
create or replace function public.crs_phone_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user = 'authenticated' and new.phone is distinct from old.phone
     and coalesce(public.crs_role(), '') not in ('admin', 'super_admin') then
    raise exception 'Only the School Administrator can change a phone number';
  end if;
  return new;
end $$;
drop trigger if exists crs_phone_guard on public.users;
create trigger crs_phone_guard before update on public.users
  for each row execute function public.crs_phone_guard();

commit;
