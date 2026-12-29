-- Each school picks its report card design; each certificate type its design and wording.
alter table public.school_branding
  add column if not exists report_card_design text not null default 'classic'
  check (report_card_design in ('classic','modern','traditional'));
alter table public.certificate_templates
  add column if not exists design text not null default 'modern'
  check (design in ('modern','classic','elegant')),
  add column if not exists body_text text;
