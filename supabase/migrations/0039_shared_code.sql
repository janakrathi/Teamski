-- ==========================================
-- 0039 SHARED TEAMSKI CODE
-- ==========================================
--
-- A Teamski Code session shared with a project.
-- The code and the agent stay on one person's
-- computer (the host); teammates watch the session
-- and send it requests from the project, and the
-- host approves every change on their own computer.
--
-- Every table is read and written by the server
-- only (service role): the API checks membership
-- and roles on each call.
--

-- A computer running Teamski desktop, seen while
-- its owner is signed in. Teammates can pick one of
-- their project's online computers to start on.
create table if not exists public.code_devices (
  id uuid primary key default gen_random_uuid(),

  user_id uuid not null
    references auth.users (id)
    on delete cascade,

  -- A random id the app keeps, so one computer is one
  -- row however often it signs in.
  device_key text not null,

  name text not null,
  platform text not null default '',
  app_version text not null default '',

  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),

  unique (user_id, device_key)
);


create table if not exists public.code_rooms (
  id uuid primary key default gen_random_uuid(),

  project_id uuid not null
    references public.projects (id)
    on delete cascade,

  host_user_id uuid not null
    references auth.users (id)
    on delete cascade,

  device_id uuid not null
    references public.code_devices (id)
    on delete cascade,

  requested_by uuid
    references auth.users (id)
    on delete set null,

  title text not null default 'Shared session',

  -- Only the folder's name, never its path.
  folder_name text not null default '',

  -- requested: a teammate asked the host to start
  -- live:      the host's computer is running it
  -- declined / closed: over
  status text not null default 'live'
    check (status in ('requested', 'live', 'declined', 'closed')),

  -- What teammates' requests may do without asking
  -- the host: 'ask' (nothing) or 'auto-edit' (edits).
  -- Commands always ask.
  remote_mode text not null default 'ask'
    check (remote_mode in ('ask', 'auto-edit')),

  -- The session as the host's app last sent it,
  -- sealed (transcript, approval waiting, task list).
  state jsonb,
  state_version integer not null default 0,

  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists code_rooms_project_idx
  on public.code_rooms (project_id, updated_at desc);

create index if not exists code_rooms_device_idx
  on public.code_rooms (device_id, status);


-- Requests from teammates, waiting for the host's app
-- to pick them up. The text is sealed.
create table if not exists public.code_room_messages (
  id bigint generated always as identity primary key,

  room_id uuid not null
    references public.code_rooms (id)
    on delete cascade,

  author_id uuid not null
    references auth.users (id)
    on delete cascade,

  author_name text not null default '',
  body text not null,

  created_at timestamptz not null default now()
);

create index if not exists code_room_messages_room_idx
  on public.code_room_messages (room_id, id);


alter table public.code_devices enable row level security;
alter table public.code_rooms enable row level security;
alter table public.code_room_messages enable row level security;

grant all privileges on public.code_devices to service_role;
grant all privileges on public.code_rooms to service_role;
grant all privileges on public.code_room_messages to service_role;

notify pgrst, 'reload schema';
