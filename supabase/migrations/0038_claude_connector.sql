-- ==========================================
-- TEAMSKI AS A CONNECTOR FOR CLAUDE
-- ==========================================
--
-- Lets each person add Teamski to their own Claude
-- (or any AI that speaks MCP) and point it at one of
-- their projects. Their AI can then read the project's
-- shared memory and files, and save to that memory, so
-- a whole team's AIs work from the same notes.
--
-- Sign-in is OAuth with PKCE:
--
--   connector_clients  the apps that registered (Claude,
--                      ChatGPT, an IDE...). Public
--                      clients: no secret.
--   connector_codes    one-time codes, minutes long,
--                      swapped for tokens.
--   connector_grants   "this person let this app into
--                      this project". Revoking one cuts
--                      the app off at once.
--   connector_tokens   access and refresh tokens, stored
--                      only as SHA-256 hashes.
--
-- Only the server touches these tables (service role).
-- Row-level security is on with no policies, so a
-- browser can read none of it.
--
-- Run once in the Supabase SQL editor. Safe to re-run.
--

create table if not exists public.connector_clients (
  client_id text primary key,
  client_name text not null default 'An AI app',
  redirect_uris text[] not null,
  created_at timestamptz not null default now()
);


create table if not exists public.connector_grants (
  id uuid primary key default gen_random_uuid(),

  client_id text not null
    references public.connector_clients (client_id)
    on delete cascade,

  user_id uuid not null
    references auth.users (id)
    on delete cascade,

  project_id uuid not null
    references public.projects (id)
    on delete cascade,

  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index if not exists connector_grants_user_idx
  on public.connector_grants (user_id, created_at desc);


create table if not exists public.connector_codes (
  code_hash text primary key,

  grant_id uuid not null
    references public.connector_grants (id)
    on delete cascade,

  redirect_uri text not null,
  code_challenge text not null,
  expires_at timestamptz not null,
  used_at timestamptz
);


create table if not exists public.connector_tokens (
  token_hash text primary key,

  grant_id uuid not null
    references public.connector_grants (id)
    on delete cascade,

  -- 'access' | 'refresh'
  kind text not null check (kind in ('access', 'refresh')),

  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists connector_tokens_grant_idx
  on public.connector_tokens (grant_id);


alter table public.connector_clients enable row level security;
alter table public.connector_grants enable row level security;
alter table public.connector_codes enable row level security;
alter table public.connector_tokens enable row level security;

grant all privileges on public.connector_clients to service_role;
grant all privileges on public.connector_grants to service_role;
grant all privileges on public.connector_codes to service_role;
grant all privileges on public.connector_tokens to service_role;

notify pgrst, 'reload schema';
