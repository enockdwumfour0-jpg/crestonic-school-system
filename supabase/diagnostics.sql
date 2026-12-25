-- Read-only. Run in the Supabase SQL Editor and copy the single JSON result.
select jsonb_pretty(jsonb_build_object(
  'tables_without_rls', (select jsonb_agg(relname order by relname) from pg_class
     where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity),
  'columns', (select jsonb_object_agg(table_name, cols) from (
     select table_name, jsonb_agg(column_name || ' ' || data_type order by ordinal_position) cols
     from information_schema.columns where table_schema = 'public'
     and table_name in ('users','audit_logs','subscriptions','subscription_payments','fees','schools','platform_settings')
     group by table_name) c),
  'foreign_keys', (select jsonb_agg(conrelid::regclass::text || ': ' || pg_get_constraintdef(oid)) from pg_constraint
     where contype = 'f' and conrelid::regclass::text in ('audit_logs','public.audit_logs','users','public.users')),
  'policies', (select jsonb_agg(schemaname || '.' || tablename || ' | ' || policyname || ' | ' || permissive || ' ' || cmd
       || ' | using ' || coalesce(qual, '-') || ' | check ' || coalesce(with_check, '-') order by tablename, policyname)
     from pg_policies where schemaname in ('public','storage')),
  'buckets', (select jsonb_agg(jsonb_build_object('id', id, 'public', public, 'max', file_size_limit, 'mime', allowed_mime_types)) from storage.buckets),
  'functions', (select jsonb_agg(proname order by proname) from pg_proc where pronamespace = 'public'::regnamespace)
)) as report;
