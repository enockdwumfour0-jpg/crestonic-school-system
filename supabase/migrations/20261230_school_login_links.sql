-- One login link per school: /s/<slug>.

alter table public.schools add column if not exists slug text;

create unique index if not exists schools_slug_key on public.schools (slug);

create or replace function public.crs_school_slug()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_base text;
  v_slug text;
  v_n int := 1;
begin
  -- The link is fixed once given: renaming a school must not break it.
  if tg_op = 'UPDATE' and old.slug is not null then
    new.slug := old.slug;
    return new;
  end if;

  v_base := trim(both '-' from regexp_replace(lower(coalesce(new.name, '')), '[^a-z0-9]+', '-', 'g'));
  v_base := trim(both '-' from left(v_base, 50));
  if v_base = '' then v_base := 'school'; end if;

  v_slug := v_base;
  while exists (select 1 from public.schools where slug = v_slug and id <> new.id) loop
    v_n := v_n + 1;
    v_slug := v_base || '-' || v_n;
  end loop;
  new.slug := v_slug;
  return new;
end $$;

drop trigger if exists crs_school_slug on public.schools;
create trigger crs_school_slug before insert or update on public.schools
  for each row execute function public.crs_school_slug();

-- Existing schools get their link now (the trigger fills it in).
update public.schools set slug = null where slug is null;

-- What a school's login page may show before anyone signs in. Nothing else.
create or replace function public.get_school_login_page(p_slug text)
returns table (
  name text, logo_url text, welcome_message text,
  button_color text, bg_color text, bg_image_url text, card_style text
)
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce(nullif(trim(b.display_name), ''), s.name), b.logo_url, b.login_welcome_message,
         b.button_color, b.login_bg_color, b.login_bg_image_url, b.login_card_style
  from public.schools s
  left join public.school_branding b on b.school_id = s.id
  where s.slug = lower(p_slug) and s.status = 'active'
  limit 1;
$$;

revoke all on function public.get_school_login_page(text) from public;
grant execute on function public.get_school_login_page(text) to anon, authenticated;
