-- Tinta v1.0 — local-first cloud sync schema
-- Run this in Supabase SQL Editor once for the project.

create table if not exists public.tinta_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  client_updated_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.tinta_documents (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  content text not null default '',
  client_updated_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table if not exists public.tinta_versions (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  document_id text not null,
  document_name text not null,
  content text not null default '',
  created_at timestamptz not null,
  reason text not null check (reason in ('autosave', 'manual', 'before-restore', 'conflict')),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create index if not exists tinta_documents_user_updated_idx
  on public.tinta_documents (user_id, client_updated_at desc);
create index if not exists tinta_versions_user_document_idx
  on public.tinta_versions (user_id, document_id, created_at desc);

alter table public.tinta_state enable row level security;
alter table public.tinta_documents enable row level security;
alter table public.tinta_versions enable row level security;

-- Recreate policies idempotently.
drop policy if exists "tinta_state_own" on public.tinta_state;
create policy "tinta_state_own" on public.tinta_state
  for all using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "tinta_documents_own" on public.tinta_documents;
create policy "tinta_documents_own" on public.tinta_documents
  for all using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "tinta_versions_own" on public.tinta_versions;
create policy "tinta_versions_own" on public.tinta_versions
  for all using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Keep server-side updated_at useful for diagnostics without trusting the client clock.
create or replace function public.tinta_touch_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists tinta_state_touch on public.tinta_state;
create trigger tinta_state_touch before update on public.tinta_state
for each row execute function public.tinta_touch_updated_at();

drop trigger if exists tinta_documents_touch on public.tinta_documents;
create trigger tinta_documents_touch before update on public.tinta_documents
for each row execute function public.tinta_touch_updated_at();

drop trigger if exists tinta_versions_touch on public.tinta_versions;
create trigger tinta_versions_touch before update on public.tinta_versions
for each row execute function public.tinta_touch_updated_at();
