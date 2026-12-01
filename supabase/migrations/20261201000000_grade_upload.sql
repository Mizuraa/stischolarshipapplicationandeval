-- Phase 1: allow anonymous grade-document uploads to the private bucket.
-- The bucket itself stays private; only INSERT is added.
drop policy if exists "scholarship docs anon upload" on storage.objects;
create policy "scholarship docs anon upload"
  on storage.objects
  for insert
  to anon, authenticated
  with check (bucket_id = 'scholarship-docs');

-- Server-side limits: 5 MB, grade documents only.
update storage.buckets
set file_size_limit = 5242880,
    allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'application/pdf']
where id = 'scholarship-docs';

-- Phase 2: parsed grade results. Service role only; no anon policies.
create table if not exists public.grade_reports (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null unique
    references public.application(id) on delete cascade,
  student_number text not null,
  storage_path text not null,
  status text not null default 'pending'
    check (status in ('pending', 'parsed', 'failed', 'confirmed')),
  parsed jsonb,
  raw_text text,
  error text,
  model text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists grade_reports_student_number_idx
  on public.grade_reports (student_number);

alter table public.grade_reports enable row level security;
revoke all on public.grade_reports from anon, authenticated;
grant all on public.grade_reports to service_role;
