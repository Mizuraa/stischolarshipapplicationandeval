-- Revert the grade-upload / grade-parsing work.
-- Safe to run more than once. Apply with:
--   npx --no-install supabase db query --remote=lrmlqbyuithzyuxhehvu --file supabase/rollback/20261201000000_grade_upload_down.sql --yes

-- Phase 2: parsed grade results.
drop table if exists public.grade_reports;

-- Service-role settings fallback.
drop table if exists public.app_settings;

-- Phase 1: anonymous uploads to the bucket.
drop policy if exists "scholarship docs anon upload" on storage.objects;

-- Server-side bucket limits (bucket already existed with no limits).
update storage.buckets
set file_size_limit = null,
    allowed_mime_types = null
where id = 'scholarship-docs';
