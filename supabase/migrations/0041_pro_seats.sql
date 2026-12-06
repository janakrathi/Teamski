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
