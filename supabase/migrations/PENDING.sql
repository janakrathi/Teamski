-- ==========================================
-- WHICH MESSAGE A REPLY ANSWERS
-- ==========================================
--
-- In a shared channel several people talk to the agent
-- at once, and replies stream back in whatever order
-- they finish - a quick "hi" is answered before a long
-- "write me an essay". Without a link, you cannot tell
-- which reply answers which message.
--
-- This adds reply_to: the message a reply answers. The
-- app fills it when it saves an agent reply, and the UI
-- shows "replying to …" above a reply so the thread is
-- readable however the messages are ordered.
--
-- Run once in the Supabase SQL editor. Safe to re-run.
--

alter table public.messages
  add column if not exists reply_to uuid
    references public.messages (id)
    on delete set null;

notify pgrst, 'reload schema';


-- ==========================================
-- COMING-BACK NUDGE
-- ==========================================
--
-- One column so the worker can email someone who
-- signed up, looked once, and never came back -
-- and email them only once, ever.
--
--   winback_sent_at  when that one nudge went out.
--                    Null means it has not, so they
--                    are still a candidate; set means
--                    leave them alone.
--
-- Signup time and whether they returned both live on
-- auth.users (created_at, last_sign_in_at), which the
-- worker reads with the service role. This is just the
-- "already nudged" mark, kept next to the person.
--
-- Run once in the Supabase SQL editor. Safe to re-run.
--

alter table public.profiles
  add column if not exists winback_sent_at timestamptz;

notify pgrst, 'reload schema';


-- ==========================================
-- VIEWERS, PRIVATE CHANNELS, AUDIT LOG, SKILLS
-- ==========================================
--
-- 1. A fourth role, 'viewer': reads the channels it is
--    allowed into and nothing else - no posting, no
--    agents, no uploads, no new channels.
--
-- 2. Private channels. A channel is open to everyone in
--    the project (as now) or restricted to the people
--    listed in channel_members. Owners and admins see
--    every channel; a viewer sees only the channels they
--    are listed on. Messages, files, memory, agents and
--    runs follow the channel they belong to.
--
-- 3. An audit log of who changed what in a project,
--    readable by its owner and admins. Written by the
--    server only.
--
-- 4. Project skills: instructions (a SKILL.md) brought
--    in from a GitHub repo, which the agent loads when a
--    task calls for one, on any model.
--
-- Run this once in the Supabase SQL editor. Safe to run
-- more than once.
--


-- ------------------------------------------
-- 1. THE VIEWER ROLE
-- ------------------------------------------

alter table public.project_members
  drop constraint if exists project_members_role_check;

alter table public.project_members
  add constraint project_members_role_check
  check (role in ('owner', 'admin', 'member', 'viewer'));


-- In the project, and allowed to change things in it:
-- anyone but a viewer.

create or replace function public.is_project_contributor(
  p_project_id uuid
)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
      from public.project_members pm
     where pm.project_id = p_project_id
       and pm.user_id = auth.uid()
       and pm.role <> 'viewer'
  );
$$;


-- ------------------------------------------
-- 2. PRIVATE CHANNELS
-- ------------------------------------------

alter table public.channels
  add column if not exists restricted boolean not null default false;

create table if not exists public.channel_members (
  channel_id uuid not null
    references public.channels (id)
    on delete cascade,

  user_id uuid not null
    references auth.users (id)
    on delete cascade,

  added_by uuid
    references auth.users (id)
    on delete set null,

  created_at timestamptz not null default now(),

  primary key (channel_id, user_id)
);

create index if not exists channel_members_user_idx
  on public.channel_members (user_id);


-- May the signed-in person see this channel? In its
-- project, and one of: they run the project; they are
-- listed on the channel; or it is open and they are not
-- a viewer. A viewer sees only the channels they were
-- given. SECURITY DEFINER so policies can call it
-- without recursing.

create or replace function public.can_view_channel(
  p_channel_id uuid
)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
      from public.channels c
      join public.project_members pm
        on pm.project_id = c.project_id
       and pm.user_id = auth.uid()
     where c.id = p_channel_id
       and (
         (not c.restricted and pm.role <> 'viewer')
         or pm.role in ('owner', 'admin')
         or exists (
           select 1
             from public.channel_members cm
            where cm.channel_id = c.id
              and cm.user_id = auth.uid()
         )
       )
  );
$$;


-- May they post in it? Seeing it, and not a viewer.

create or replace function public.can_post_channel(
  p_channel_id uuid
)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select public.can_view_channel(p_channel_id)
     and exists (
       select 1
         from public.channels c
         join public.project_members pm
           on pm.project_id = c.project_id
          and pm.user_id = auth.uid()
        where c.id = p_channel_id
          and pm.role <> 'viewer'
     );
$$;


-- A file the person may not see, because it belongs to a
-- private channel they are not in. For the storage
-- policy, which cannot read attachments through their
-- own row-level security.

create or replace function public.attachment_hidden(
  p_path text
)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
      from public.attachments a
     where a.storage_path = p_path
       and a.channel_id is not null
       and not public.can_view_channel(a.channel_id)
  );
$$;

grant execute on function public.is_project_contributor(uuid) to authenticated;
grant execute on function public.can_view_channel(uuid) to authenticated;
grant execute on function public.can_post_channel(uuid) to authenticated;
grant execute on function public.attachment_hidden(text) to authenticated;


-- Who is in a private channel: visible to the people who
-- can see the channel. Changed only by the server (the
-- channel access route checks who may).

alter table public.channel_members enable row level security;

drop policy if exists "See who is in channels you can see"
  on public.channel_members;

create policy "See who is in channels you can see"
  on public.channel_members
  for select
  to authenticated
  using (public.can_view_channel(channel_id));

grant select on public.channel_members to authenticated;
grant all privileges on public.channel_members to service_role;


-- Only an owner or admin makes a channel private or open
-- again from a browser; the server (service role, no
-- auth.uid()) may, after its own check.

create or replace function public.guard_channel_restricted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.restricted and not public.is_project_admin(new.project_id) then
      raise exception 'Only an owner or admin can make a channel private.';
    end if;
  elsif new.restricted is distinct from old.restricted
    and not public.is_project_admin(new.project_id) then
    raise exception 'Only an owner or admin can change who sees a channel.';
  end if;

  return new;
end;
$$;

drop trigger if exists channels_guard_restricted on public.channels;

create trigger channels_guard_restricted
  before insert or update on public.channels
  for each row execute function public.guard_channel_restricted();


-- Every policy on channels, messages and the rest is
-- replaced, by whatever name it had, with one that knows
-- about private channels and viewers.

do $$
declare pol record;
begin
  for pol in
    select tablename, policyname
      from pg_policies
     where schemaname = 'public'
       and (
         tablename = 'channels'
         or (tablename = 'messages' and cmd in ('SELECT', 'INSERT', 'DELETE'))
       )
  loop
    execute format('drop policy if exists %I on public.%I', pol.policyname, pol.tablename);
  end loop;
end $$;


-- CHANNELS

create policy "See channels you are allowed in"
  on public.channels
  for select
  to authenticated
  using (public.can_view_channel(id));

create policy "Contributors create channels"
  on public.channels
  for insert
  to authenticated
  with check (public.is_project_contributor(project_id));

create policy "Contributors rename channels they see"
  on public.channels
  for update
  to authenticated
  using (public.can_post_channel(id))
  with check (public.is_project_contributor(project_id));

create policy "Contributors delete channels they see"
  on public.channels
  for delete
  to authenticated
  using (public.can_post_channel(id));


-- MESSAGES

create policy "Read messages in channels you can see"
  on public.messages
  for select
  to authenticated
  using (
    public.is_project_member(project_id)
    and (channel_id is null or public.can_view_channel(channel_id))
  );

create policy "Post your own messages"
  on public.messages
  for insert
  to authenticated
  with check (
    role = 'user'
    and user_id = auth.uid()
    and public.is_project_contributor(project_id)
    and (channel_id is null or public.can_post_channel(channel_id))
  );

create policy "Delete your own, or the agent's"
  on public.messages
  for delete
  to authenticated
  using (
    user_id = auth.uid()
    or (
      user_id is null
      and public.is_project_contributor(project_id)
      and (channel_id is null or public.can_view_channel(channel_id))
    )
  );


-- ATTACHMENTS (project ones; the DM policies stay)

drop policy if exists "Project members read attachments" on public.attachments;
drop policy if exists "Project members add attachments" on public.attachments;
drop policy if exists "Project members update attachments" on public.attachments;
drop policy if exists "Project members delete attachments" on public.attachments;

create policy "Project members read attachments"
  on public.attachments
  for select
  to authenticated
  using (
    project_id is not null
    and public.is_project_member(project_id)
    and (channel_id is null or public.can_view_channel(channel_id))
  );

create policy "Project members add attachments"
  on public.attachments
  for insert
  to authenticated
  with check (
    project_id is not null
    and public.is_project_contributor(project_id)
    and (channel_id is null or public.can_post_channel(channel_id))
  );

create policy "Project members update attachments"
  on public.attachments
  for update
  to authenticated
  using (
    project_id is not null
    and public.is_project_contributor(project_id)
    and (channel_id is null or public.can_view_channel(channel_id))
  );

create policy "Project members delete attachments"
  on public.attachments
  for delete
  to authenticated
  using (
    project_id is not null
    and public.is_project_contributor(project_id)
    and (channel_id is null or public.can_view_channel(channel_id))
  );


-- The files themselves.

drop policy if exists "Project members read attachment files" on storage.objects;
drop policy if exists "Project members upload attachment files" on storage.objects;
drop policy if exists "Project members delete attachment files" on storage.objects;

create policy "Project members read attachment files"
  on storage.objects
  for select
  using (
    bucket_id = 'attachments'
    and exists (
      select 1
        from public.project_members pm
       where pm.user_id = auth.uid()
         and pm.project_id::text = (storage.foldername(name))[1]
    )
    and not public.attachment_hidden(name)
  );

create policy "Project members upload attachment files"
  on storage.objects
  for insert
  with check (
    bucket_id = 'attachments'
    and exists (
      select 1
        from public.project_members pm
       where pm.user_id = auth.uid()
         and pm.role <> 'viewer'
         and pm.project_id::text = (storage.foldername(name))[1]
    )
  );

create policy "Project members delete attachment files"
  on storage.objects
  for delete
  using (
    bucket_id = 'attachments'
    and exists (
      select 1
        from public.project_members pm
       where pm.user_id = auth.uid()
         and pm.role <> 'viewer'
         and pm.project_id::text = (storage.foldername(name))[1]
    )
    and not public.attachment_hidden(name)
  );


-- MEMORY

drop policy if exists "Project members manage summaries" on public.conversation_summaries;
drop policy if exists "Read summaries you can see" on public.conversation_summaries;
drop policy if exists "Contributors write summaries" on public.conversation_summaries;

create policy "Read summaries you can see"
  on public.conversation_summaries
  for select
  to authenticated
  using (
    public.is_project_member(project_id)
    and (channel_id is null or public.can_view_channel(channel_id))
  );

create policy "Contributors write summaries"
  on public.conversation_summaries
  for all
  to authenticated
  using (
    public.is_project_contributor(project_id)
    and (channel_id is null or public.can_view_channel(channel_id))
  )
  with check (
    public.is_project_contributor(project_id)
    and (channel_id is null or public.can_view_channel(channel_id))
  );

drop policy if exists "Project members manage facts" on public.memory_facts;
drop policy if exists "Read facts you can see" on public.memory_facts;
drop policy if exists "Contributors write facts" on public.memory_facts;

create policy "Read facts you can see"
  on public.memory_facts
  for select
  to authenticated
  using (
    public.is_project_member(project_id)
    and (channel_id is null or public.can_view_channel(channel_id))
  );

create policy "Contributors write facts"
  on public.memory_facts
  for all
  to authenticated
  using (
    public.is_project_contributor(project_id)
    and (channel_id is null or public.can_view_channel(channel_id))
  )
  with check (
    public.is_project_contributor(project_id)
    and (channel_id is null or public.can_view_channel(channel_id))
  );


-- AGENTS, RUNS, EVENTS, SCHEDULES

drop policy if exists "Project members read agents" on public.agents;
drop policy if exists "Project members update agents" on public.agents;

create policy "Project members read agents"
  on public.agents
  for select
  to authenticated
  using (
    public.is_project_member(project_id)
    and (channel_id is null or public.can_view_channel(channel_id))
  );

create policy "Project members update agents"
  on public.agents
  for update
  to authenticated
  using (
    public.is_project_contributor(project_id)
    and (channel_id is null or public.can_view_channel(channel_id))
  );

drop policy if exists "Project members read agent events" on public.agent_events;

create policy "Project members read agent events"
  on public.agent_events
  for select
  to authenticated
  using (
    public.is_project_member(project_id)
    and exists (
      select 1 from public.agents a where a.id = agent_events.agent_id
    )
  );

drop policy if exists "Project members read runs" on public.agent_runs;
drop policy if exists "Project members start runs" on public.agent_runs;
drop policy if exists "Project members control runs" on public.agent_runs;

create policy "Project members read runs"
  on public.agent_runs
  for select
  to authenticated
  using (
    public.is_project_member(project_id)
    and (channel_id is null or public.can_view_channel(channel_id))
  );

create policy "Project members start runs"
  on public.agent_runs
  for insert
  to authenticated
  with check (
    public.is_project_contributor(project_id)
    and (channel_id is null or public.can_post_channel(channel_id))
  );

create policy "Project members control runs"
  on public.agent_runs
  for update
  to authenticated
  using (
    public.is_project_contributor(project_id)
    and (channel_id is null or public.can_view_channel(channel_id))
  );

drop policy if exists "Project members read schedules" on public.agent_schedules;
drop policy if exists "Project members add schedules" on public.agent_schedules;

create policy "Project members read schedules"
  on public.agent_schedules
  for select
  to authenticated
  using (
    public.is_project_member(project_id)
    and (channel_id is null or public.can_view_channel(channel_id))
  );

create policy "Project members add schedules"
  on public.agent_schedules
  for insert
  to authenticated
  with check (
    created_by = auth.uid()
    and public.is_project_contributor(project_id)
    and (channel_id is null or public.can_post_channel(channel_id))
  );


-- MEMBERS AND INVITES: an owner or admin adds members or
-- viewers, never owners.

do $$
declare pol record;
begin
  for pol in
    select policyname
      from pg_policies
     where schemaname = 'public'
       and tablename = 'project_members'
       and cmd = 'INSERT'
  loop
    execute format('drop policy if exists %I on public.project_members', pol.policyname);
  end loop;
end $$;

create policy "Admins add members and viewers"
  on public.project_members
  for insert
  to authenticated
  with check (
    role in ('member', 'viewer')
    and public.is_project_admin(project_id)
  );

drop policy if exists "Members send member invites" on public.project_invites;
drop policy if exists "Members update invites" on public.project_invites;
drop policy if exists "Admins send invites" on public.project_invites;
drop policy if exists "Admins update invites" on public.project_invites;

create policy "Admins send invites"
  on public.project_invites
  for insert
  to authenticated
  with check (
    coalesce(role, 'member') in ('member', 'viewer')
    and public.is_project_admin(project_id)
  );

create policy "Admins update invites"
  on public.project_invites
  for update
  to authenticated
  using (public.is_project_admin(project_id))
  with check (
    coalesce(role, 'member') in ('member', 'viewer')
    and public.is_project_admin(project_id)
  );


-- ------------------------------------------
-- 3. AUDIT LOG
-- ------------------------------------------

create table if not exists public.audit_log (
  id bigint generated always as identity primary key,

  project_id uuid not null
    references public.projects (id)
    on delete cascade,

  -- Who did it. Null when the system did.
  actor_id uuid
    references auth.users (id)
    on delete set null,

  -- What happened, e.g. 'member.role', 'channel.access'.
  action text not null,

  -- What it happened to, in words ("@riya", "#design").
  target text,

  details jsonb not null default '{}'::jsonb,

  created_at timestamptz not null default now()
);

create index if not exists audit_log_project_idx
  on public.audit_log (project_id, created_at desc);

alter table public.audit_log enable row level security;

drop policy if exists "Owners and admins read the audit log" on public.audit_log;

create policy "Owners and admins read the audit log"
  on public.audit_log
  for select
  to authenticated
  using (public.is_project_admin(project_id));

grant select on public.audit_log to authenticated;
grant all privileges on public.audit_log to service_role;


-- ------------------------------------------
-- 4. PROJECT SKILLS
-- ------------------------------------------

create table if not exists public.project_skills (
  id uuid primary key default gen_random_uuid(),

  project_id uuid not null
    references public.projects (id)
    on delete cascade,

  -- From the SKILL.md front matter.
  name text not null,
  description text not null default '',

  -- The instructions themselves, loaded when used.
  body text not null,

  -- Where it came from: the GitHub page of the
  -- SKILL.md, so it can be refreshed.
  source text,

  enabled boolean not null default true,

  added_by uuid
    references auth.users (id)
    on delete set null,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (project_id, name)
);

alter table public.project_skills enable row level security;

drop policy if exists "Members read their project's skills" on public.project_skills;

create policy "Members read their project's skills"
  on public.project_skills
  for select
  to authenticated
  using (public.is_project_member(project_id));

grant select on public.project_skills to authenticated;
grant all privileges on public.project_skills to service_role;


notify pgrst, 'reload schema';


-- ==========================================
-- VIEWERS SEE OPEN CHANNELS
-- ==========================================
--
-- 0034 had a viewer see only the channels they were
-- ticked on, even open ones. Now an open channel is
-- open to everyone in the project, viewers included
-- (they read it; they still cannot post). A private
-- channel is still only for the people ticked on it,
-- plus owners and admins.
--
-- Run this once in the Supabase SQL editor, after 0034.
-- Safe to run more than once.
--

create or replace function public.can_view_channel(
  p_channel_id uuid
)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
      from public.channels c
      join public.project_members pm
        on pm.project_id = c.project_id
       and pm.user_id = auth.uid()
     where c.id = p_channel_id
       and (
         not c.restricted
         or pm.role in ('owner', 'admin')
         or exists (
           select 1
             from public.channel_members cm
            where cm.channel_id = c.id
              and cm.user_id = auth.uid()
         )
       )
  );
$$;

notify pgrst, 'reload schema';


-- ==========================================
-- WHICH MODEL WROTE A REPLY
-- ==========================================
--
-- An agent reply is labelled with the model that wrote
-- it ("GPT-OSS 120B", "Qwen3.8 27B") instead of "Agent".
-- The app fills this when it saves a reply - including
-- the model that took over when the first one hit its
-- limit. Replies saved before this stay "Agent".
--
-- Run once in the Supabase SQL editor. Safe to re-run.
--

alter table public.messages
  add column if not exists model text;

notify pgrst, 'reload schema';


-- ==========================================
-- FIX: CREATING A CHANNEL AFTER 0034
-- ==========================================
--
-- 0034's "who can see a channel" rule looked the channel
-- up by id. When a channel is created and the new row is
-- asked for back in the same statement, that lookup does
-- not find it yet - so the database refused with "new row
-- violates row-level security policy for table
-- channels".
--
-- The rule now decides from the row itself (its project,
-- whether it is private) instead of looking it up. Same
-- rule as 0035: open channels for everyone in the
-- project, viewers included; private channels for the
-- people listed, plus owners and admins.
--
-- Run once in the Supabase SQL editor, after 0034 and
-- 0035. Safe to run more than once.
--

create or replace function public.can_view_channel_row(
  p_channel_id uuid,
  p_project_id uuid,
  p_restricted boolean
)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
      from public.project_members pm
     where pm.project_id = p_project_id
       and pm.user_id = auth.uid()
       and (
         not coalesce(p_restricted, false)
         or pm.role in ('owner', 'admin')
         or exists (
           select 1
             from public.channel_members cm
            where cm.channel_id = p_channel_id
              and cm.user_id = auth.uid()
         )
       )
  );
$$;

grant execute on function public.can_view_channel_row(uuid, uuid, boolean) to authenticated;

drop policy if exists "See channels you are allowed in" on public.channels;

create policy "See channels you are allowed in"
  on public.channels
  for select
  to authenticated
  using (public.can_view_channel_row(id, project_id, restricted));

notify pgrst, 'reload schema';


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


-- ==========================================
-- 0040 PROMO CODES
-- ==========================================
--
-- Codes that give a project the Team plan free for a
-- while, for partners such as hackathons (e.g. 6
-- months of Team for HackOdisha 6.0 participants,
-- until 31 December 2026).
--
-- Rules (enforced by the API and these constraints):
--   - one redemption per code per account
--   - one redemption per code per project
--   - a cap on total redemptions, and an end date
--   - never touches a project on a paid plan
--
-- Server only (service role). Run once in the
-- Supabase SQL editor. Safe to re-run.
--

create table if not exists public.promo_codes (
  code text primary key,

  -- Who it's for, e.g. 'hackodisha'. Used to report
  -- redemptions per partner.
  partner text not null default '',
  label text not null default '',

  months integer not null check (months between 1 and 24),

  max_redemptions integer not null default 1000,
  redeemed_count integer not null default 0,

  expires_at timestamptz,
  active boolean not null default true,

  created_at timestamptz not null default now()
);


create table if not exists public.promo_redemptions (
  id bigint generated always as identity primary key,

  code text not null
    references public.promo_codes (code)
    on delete cascade,

  user_id uuid not null
    references auth.users (id)
    on delete cascade,

  project_id uuid not null
    references public.projects (id)
    on delete cascade,

  -- The Team plan's end date this redemption set.
  period_end timestamptz not null,

  redeemed_at timestamptz not null default now(),

  unique (code, user_id),
  unique (code, project_id)
);

create index if not exists promo_redemptions_code_idx
  on public.promo_redemptions (code, redeemed_at);


-- Take one place under a code's cap, or nothing when
-- it's full, ended or switched off. One statement, so
-- two people redeeming at once can't both take the
-- last place.
create or replace function public.claim_promo_slot(p_code text)
returns boolean
language sql
security definer
set search_path = public
as $$
  update public.promo_codes
     set redeemed_count = redeemed_count + 1
   where code = p_code
     and active
     and (expires_at is null or expires_at > now())
     and redeemed_count < max_redemptions
  returning true;
$$;

-- Give a place back when the redemption didn't go
-- through.
create or replace function public.release_promo_slot(p_code text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.promo_codes
     set redeemed_count = greatest(redeemed_count - 1, 0)
   where code = p_code;
$$;

revoke all on function public.claim_promo_slot(text) from public, anon, authenticated;
revoke all on function public.release_promo_slot(text) from public, anon, authenticated;
grant execute on function public.claim_promo_slot(text) to service_role;
grant execute on function public.release_promo_slot(text) to service_role;


alter table public.promo_codes enable row level security;
alter table public.promo_redemptions enable row level security;

grant all privileges on public.promo_codes to service_role;
grant all privileges on public.promo_redemptions to service_role;


-- Codes themselves are added privately in the SQL
-- editor, never here: this repository is public, and a
-- code anyone can read isn't a code. Store them in
-- capitals without dashes (people may type either).
--
-- An early version created HACKODISHA6; it is
-- switched off.
update public.promo_codes set active = false where code = 'HACKODISHA6';

notify pgrst, 'reload schema';


-- ==========================================
-- 0041 PRO: PER-PERSON SEATS
-- ==========================================
--
-- Teamski's paid plan becomes Pro, paid per person
-- (lib/payments/seats.ts):
--
--   - each person has a Pro seat: paid monthly, a 7-day
--     trial once per account, or from a promo code. It
--     lives in public.subscriptions (one row a person);
--   - a project is a Pro project (projects.pro) when
--     someone with a seat made it Pro. Everyone posting
--     in a Pro project needs a seat; someone without
--     one gets the 7-day trial the first time, then is
--     asked to buy Pro or leave;
--   - projects already on the old per-project Team plan
--     (paid or the 2-month trial) keep it until their
--     period ends, then are Pro projects.
--
-- The plan is still stored as 'team' (only its name
-- changes to Pro), so nothing else has to move.
--
-- Run once in the Supabase SQL editor. Safe to re-run.
--

alter table public.subscriptions
  add column if not exists provider text,
  add column if not exists provider_subscription_id text,
  add column if not exists trial_started_at timestamptz,
  add column if not exists reminder_sent_at timestamptz,
  add column if not exists shown_currency text;

alter table public.projects
  add column if not exists pro boolean not null default false;

-- Projects on the old Team plan become Pro projects:
-- they keep Team until their period ends, and after
-- that their members need seats.
update public.projects p
   set pro = true
  from public.project_subscriptions s
 where s.project_id = p.id
   and s.plan = 'team'
   and s.current_period_end > now();

-- A code now gives the person a Pro seat, not one
-- project, so a redemption may have no project.
alter table public.promo_redemptions
  alter column project_id drop not null;

notify pgrst, 'reload schema';
