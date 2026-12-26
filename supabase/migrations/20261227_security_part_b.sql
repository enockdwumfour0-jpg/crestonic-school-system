-- Security, part B. Apply only AFTER the matching app update is live,
-- otherwise certificate checks and student photos stop working.
begin;
drop view if exists public.certificate_verification_public;
update storage.buckets set public = false where id = 'student-photos';
commit;
