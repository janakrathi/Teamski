-- ==========================================
-- 0040 PROMO CODES
-- ==========================================
--
-- Codes that give a project the Team plan free for a
-- while, for partners such as hackathons. The first
-- one is HACKODISHA6: 6 months of Team for HackOdisha
-- 6.0 participants, until 31 December 2026.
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


-- HackOdisha 6.0: 6 months of Team, until the end of
-- 31 December 2026 (India time), for up to 3,000
-- projects.
insert into public.promo_codes (code, partner, label, months, max_redemptions, expires_at)
values ('HACKODISHA6', 'hackodisha', 'HackOdisha 6.0', 6, 3000, '2026-12-31 23:59:59+05:30')
on conflict (code) do nothing;

notify pgrst, 'reload schema';
