-- =============================================================================
-- CASELEAF AI — FRESH SUPABASE POSTGRESQL + PGVECTOR SETUP SCRIPT
-- =============================================================================
-- Run this entire file in Supabase Dashboard → SQL Editor → New query → Run.
-- Safe for a fresh project. Enables pgvector, creates isolated tables, indexes,
-- strict Row-Level Security (RLS) policies, and private Storage buckets.
-- =============================================================================

-- 1. Required extensions
create extension if not exists "pgcrypto";
create extension if not exists "vector";

-- 2. Profiles (mirrors auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null unique,
  full_name text not null default '',
  role text not null default 'lawyer' check (role in ('lawyer', 'student', 'researcher', 'admin')),
  preferred_language text not null default 'auto' check (preferred_language in ('auto', 'en', 'hi', 'hinglish')),
  preferred_model text not null default 'gemini-helium',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Auto-create profile when a user registers via Supabase Auth
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 3. Matters / Cases
create table if not exists public.matters (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  case_number text not null default '',
  court_or_forum text not null default '',
  jurisdiction text not null default 'India',
  matter_type text not null default 'general' check (matter_type in ('arbitration', 'litigation', 'contract', 'regulatory', 'academic', 'general')),
  filing_date date,
  summary text not null default '',
  archived boolean not null default false,
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_matters_owner on public.matters (owner_id, archived, updated_at desc);

-- 4. Matter Membership (strict isolation between users and teams)
create table if not exists public.matter_members (
  matter_id uuid not null references public.matters (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  member_role text not null default 'owner' check (member_role in ('owner', 'editor', 'viewer')),
  added_at timestamptz not null default now(),
  primary key (matter_id, user_id)
);

create index if not exists idx_matter_members_user on public.matter_members (user_id);

-- Security-definer helper for RLS membership checks
create or replace function public.is_matter_member(target_matter uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.matter_members mm
    where mm.matter_id = target_matter
      and mm.user_id = auth.uid()
  );
$$;

create or replace function public.can_edit_matter(target_matter uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.matter_members mm
    where mm.matter_id = target_matter
      and mm.user_id = auth.uid()
      and mm.member_role in ('owner', 'editor')
  );
$$;

-- Automatically add matter creator as owner in matter_members
create or replace function public.handle_new_matter()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.matter_members (matter_id, user_id, member_role)
  values (new.id, new.owner_id, 'owner')
  on conflict (matter_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_matter_created on public.matters;
create trigger on_matter_created
  after insert on public.matters
  for each row execute function public.handle_new_matter();

-- 5. Knowledge Base Documents
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  matter_id uuid not null references public.matters (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null default 0,
  sha256 text not null,
  storage_path text,
  doc_class text not null default 'record' check (doc_class in ('agreement', 'legislation', 'judgment', 'pleading', 'correspondence', 'spreadsheet', 'media', 'web_snapshot', 'record')),
  collection_name text not null default 'General',
  tags text[] not null default '{}',
  jurisdiction text not null default 'India',
  document_date date,
  page_count integer not null default 1,
  status text not null default 'queued' check (status in ('queued', 'extracting', 'ocr_review', 'indexing', 'ready', 'failed', 'disabled')),
  error_message text,
  selected boolean not null default true,
  is_duplicate_of uuid references public.documents (id) on delete set null,
  current_version integer not null default 1,
  signed_status text not null default 'unverified' check (signed_status in ('unverified', 'appears_unsigned', 'signature_mark_review_needed')),
  review_flags jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_documents_matter_status on public.documents (matter_id, status);
create index if not exists idx_documents_sha256 on public.documents (matter_id, sha256);

-- 6. Document Version History (originals kept separate from cleaned text)
create table if not exists public.document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents (id) on delete cascade,
  matter_id uuid not null references public.matters (id) on delete cascade,
  version_number integer not null,
  raw_text text not null default '',
  cleaned_text text not null default '',
  pages_json jsonb not null default '[]'::jsonb,
  change_note text not null default '',
  approved boolean not null default true,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (document_id, version_number)
);

-- 7. Indexed Evidence Chunks (pgvector + full-text tsvector)
create table if not exists public.document_chunks (
  id uuid primary key default gen_random_uuid(),
  matter_id uuid not null references public.matters (id) on delete cascade,
  document_id uuid not null references public.documents (id) on delete cascade,
  version_number integer not null default 1,
  page_number integer not null default 1,
  clause_ref text not null default '',
  start_offset integer not null default 0,
  end_offset integer not null default 0,
  bbox jsonb,
  timestamp_label text,
  raw_excerpt text not null,
  cleaned_text text not null,
  ocr_uncertain boolean not null default false,
  embedding vector(768),
  tsv tsvector generated always as (to_tsvector('english', coalesce(clause_ref, '') || ' ' || coalesce(cleaned_text, ''))) stored,
  created_at timestamptz not null default now()
);

create index if not exists idx_chunks_matter_doc on public.document_chunks (matter_id, document_id);
create index if not exists idx_chunks_tsv on public.document_chunks using gin (tsv);
create index if not exists idx_chunks_embedding on public.document_chunks using hnsw (embedding vector_cosine_ops);

-- 8. Persistent Resumable Ingestion Jobs
create table if not exists public.ingestion_jobs (
  id uuid primary key default gen_random_uuid(),
  matter_id uuid not null references public.matters (id) on delete cascade,
  document_id uuid not null references public.documents (id) on delete cascade,
  job_type text not null check (job_type in ('extract', 'ocr', 'transcribe', 'index', 'reprocess', 'web_refresh')),
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed', 'cancelled')),
  progress integer not null default 0 check (progress between 0 and 100),
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_jobs_pending on public.ingestion_jobs (status, created_at) where status in ('queued', 'running');

-- 9. Web Sources (authorised public URLs & sitemaps with approval gate)
create table if not exists public.web_sources (
  id uuid primary key default gen_random_uuid(),
  matter_id uuid not null references public.matters (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  url text not null,
  title text not null default '',
  refresh_schedule text not null default 'manual' check (refresh_schedule in ('manual', 'daily', 'weekly')),
  approved boolean not null default false,
  last_fetched_at timestamptz,
  latest_content text not null default '',
  previous_content text not null default '',
  content_hash text not null default '',
  linked_document_id uuid references public.documents (id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'failed', 'disabled')),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 10. Conversations & Messages
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  matter_id uuid not null references public.matters (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null default 'New Research',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  matter_id uuid not null references public.matters (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  mode text not null default 'gemini' check (mode in ('gemini', 'local_search', 'error')),
  language text not null default 'auto',
  citations jsonb not null default '[]'::jsonb,
  verification_summary jsonb,
  gaps text[] not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists idx_messages_conversation on public.messages (conversation_id, created_at asc);

-- 11. Saved Answers & Custom Templates
create table if not exists public.saved_answers (
  id uuid primary key default gen_random_uuid(),
  matter_id uuid not null references public.matters (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  question text not null,
  answer text not null,
  citations jsonb not null default '[]'::jsonb,
  tags text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists public.templates (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  matter_id uuid references public.matters (id) on delete cascade,
  name text not null,
  category text not null default 'Custom',
  prompt_body text not null,
  created_at timestamptz not null default now()
);

-- 12. Audit Metadata (no document contents or secrets ever stored here)
create table if not exists public.audit_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  matter_id uuid references public.matters (id) on delete cascade,
  event_type text not null,
  target_id text,
  created_at timestamptz not null default now()
);

-- =============================================================================
-- ROW-LEVEL SECURITY (RLS) — STRICT PER-MATTER & PER-USER ISOLATION
-- =============================================================================

alter table public.profiles enable row level security;
alter table public.matters enable row level security;
alter table public.matter_members enable row level security;
alter table public.documents enable row level security;
alter table public.document_versions enable row level security;
alter table public.document_chunks enable row level security;
alter table public.ingestion_jobs enable row level security;
alter table public.web_sources enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.saved_answers enable row level security;
alter table public.templates enable row level security;
alter table public.audit_events enable row level security;

create policy "profiles_self_select" on public.profiles for select using (id = auth.uid());
create policy "profiles_self_update" on public.profiles for update using (id = auth.uid());

create policy "matters_member_select" on public.matters for select using (public.is_matter_member(id));
create policy "matters_owner_insert" on public.matters for insert with check (owner_id = auth.uid());
create policy "matters_owner_update" on public.matters for update using (public.can_edit_matter(id));
create policy "matters_owner_delete" on public.matters for delete using (owner_id = auth.uid());

create policy "members_select" on public.matter_members for select using (public.is_matter_member(matter_id));
create policy "members_owner_manage" on public.matter_members for all using (
  exists (select 1 from public.matters m where m.id = matter_id and m.owner_id = auth.uid())
);

create policy "documents_select" on public.documents for select using (public.is_matter_member(matter_id));
create policy "documents_insert" on public.documents for insert with check (public.can_edit_matter(matter_id));
create policy "documents_update" on public.documents for update using (public.can_edit_matter(matter_id));
create policy "documents_delete" on public.documents for delete using (public.can_edit_matter(matter_id));

create policy "doc_versions_select" on public.document_versions for select using (public.is_matter_member(matter_id));
create policy "doc_versions_write" on public.document_versions for all using (public.can_edit_matter(matter_id));

create policy "chunks_select" on public.document_chunks for select using (public.is_matter_member(matter_id));
create policy "chunks_write" on public.document_chunks for all using (public.can_edit_matter(matter_id));

create policy "jobs_select" on public.ingestion_jobs for select using (public.is_matter_member(matter_id));
create policy "jobs_write" on public.ingestion_jobs for all using (public.can_edit_matter(matter_id));

create policy "web_sources_select" on public.web_sources for select using (public.is_matter_member(matter_id));
create policy "web_sources_write" on public.web_sources for all using (public.can_edit_matter(matter_id));

create policy "conversations_select" on public.conversations for select using (public.is_matter_member(matter_id));
create policy "conversations_write" on public.conversations for all using (public.can_edit_matter(matter_id));

create policy "messages_select" on public.messages for select using (public.is_matter_member(matter_id));
create policy "messages_write" on public.messages for all using (public.can_edit_matter(matter_id));

create policy "saved_answers_select" on public.saved_answers for select using (public.is_matter_member(matter_id));
create policy "saved_answers_write" on public.saved_answers for all using (public.can_edit_matter(matter_id));

create policy "templates_owner_all" on public.templates for all using (owner_id = auth.uid());
create policy "audit_member_select" on public.audit_events for select using (
  user_id = auth.uid() or (matter_id is not null and public.is_matter_member(matter_id))
);

-- =============================================================================
-- HYBRID SEARCH RPC (pgvector cosine + full-text RRF, permission-filtered)
-- =============================================================================

create or replace function public.match_caseleaf_chunks(
  target_matter uuid,
  selected_doc_ids uuid[],
  query_text text,
  query_embedding vector(768),
  match_count integer default 12
)
returns table (
  id uuid,
  document_id uuid,
  page_number integer,
  clause_ref text,
  raw_excerpt text,
  cleaned_text text,
  similarity double precision,
  keyword_rank real
)
language sql
stable
as $$
  select
    c.id,
    c.document_id,
    c.page_number,
    c.clause_ref,
    c.raw_excerpt,
    c.cleaned_text,
    case when query_embedding is not null and c.embedding is not null
         then 1 - (c.embedding <=> query_embedding)
         else 0 end as similarity,
    coalesce(ts_rank_cd(c.tsv, websearch_to_tsquery('english', coalesce(query_text, ''))), 0) as keyword_rank
  from public.document_chunks c
  join public.documents d on d.id = c.document_id
  where c.matter_id = target_matter
    and public.is_matter_member(target_matter)
    and d.status = 'ready'
    and (selected_doc_ids is null or array_length(selected_doc_ids, 1) is null or c.document_id = any(selected_doc_ids))
  order by
    (case when query_embedding is not null and c.embedding is not null
          then (1 - (c.embedding <=> query_embedding)) * 0.65
          else 0 end)
    + (coalesce(ts_rank_cd(c.tsv, websearch_to_tsquery('english', coalesce(query_text, ''))), 0) * 0.35) desc
  limit least(greatest(match_count, 1), 30);
$$;

-- =============================================================================
-- PRIVATE STORAGE BUCKETS (Expiring signed URLs only — never public)
-- =============================================================================

insert into storage.buckets (id, name, public)
values
  ('caseleaf-documents', 'caseleaf-documents', false),
  ('caseleaf-exports', 'caseleaf-exports', false)
on conflict (id) do nothing;

create policy "caseleaf_docs_read" on storage.objects
  for select using (
    bucket_id = 'caseleaf-documents'
    and (storage.foldername(name))[1] is not null
    and public.is_matter_member(((storage.foldername(name))[1])::uuid)
  );

create policy "caseleaf_docs_insert" on storage.objects
  for insert with check (
    bucket_id = 'caseleaf-documents'
    and (storage.foldername(name))[1] is not null
    and public.can_edit_matter(((storage.foldername(name))[1])::uuid)
  );

create policy "caseleaf_docs_delete" on storage.objects
  for delete using (
    bucket_id = 'caseleaf-documents'
    and (storage.foldername(name))[1] is not null
    and public.can_edit_matter(((storage.foldername(name))[1])::uuid)
  );
