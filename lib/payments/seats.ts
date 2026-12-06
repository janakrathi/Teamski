import type { SupabaseClient } from "@supabase/supabase-js";

import { SELF_HOSTED, TRIAL_DAYS } from "../plans.ts";


// ==========================================
// PRO SEATS
// ==========================================
//
// Pro is paid per person (migration 0041):
//
//   - a seat is a person's own Pro: paid monthly
//     (provider "razorpay"), the 7-day trial once per
//     account ("trial"), or a promo code ("promo"). One
//     row per person in public.subscriptions; the plan
//     is stored as "team", which is shown as Pro;
//   - a Pro project (projects.pro) needs everyone who
//     posts in it to have a seat. Without one, their
//     trial starts the first time; after it, they're
//     asked to buy Pro or leave (the owner: buy Pro or
//     switch the project to Free);
//   - a project still on the old per-project Team plan
//     works as before until its period ends.
//
// The decisions are pure and tested (tests/seats.test.ts).
//

const DAY_MS = 24 * 60 * 60 * 1000;

export type SeatRow = {
  plan: string | null;
  current_period_end: string | null;
  provider: string | null;
  trial_started_at: string | null;
};

export type Seat = {
  active: boolean;
  // "razorpay" | "trial" | "promo" | null (by hand)
  provider: string | null;
  until: string | null;
  trialUsed: boolean;
};


export function seatFrom(row: SeatRow | null, now = new Date()): Seat {
  if (!row) return { active: false, provider: null, until: null, trialUsed: false };

  const until = row.current_period_end;

  const active =
    row.plan === "team" && (until === null || new Date(until).getTime() > now.getTime());

  return {
    active,
    provider: row.provider,
    until,
    // A trial that was ever started is used, whatever
    // happened after.
    trialUsed: Boolean(row.trial_started_at),
  };
}


export type Gate =
  | { ok: true; trialStarted?: boolean }
  | { ok: false; reason: "needs_seat"; isOwner: boolean };

// May this person post in this project now?
//   pro:     the project is a Pro project
//   legacy:  it's still on the old per-project plan
export function gateFor(options: {
  pro: boolean;
  legacy: boolean;
  seat: Seat;
  isOwner: boolean;
}): Gate | { ok: "start_trial" } {
  if (!options.pro || options.legacy) return { ok: true };
  if (options.seat.active) return { ok: true };
  if (!options.seat.trialUsed) return { ok: "start_trial" };

  return { ok: false, reason: "needs_seat", isOwner: options.isOwner };
}


// After paying: a month from now, or from the end of
// time already held (a trial or promo isn't lost).
export function paidUntil(existingEnd: string | null | undefined, now = new Date()): string {
  const from =
    existingEnd && new Date(existingEnd).getTime() > now.getTime() ? new Date(existingEnd) : now;

  const next = new Date(from.getTime());
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const last = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, last));

  return next.toISOString();
}


// ------------------------------------------
// READING AND WRITING SEATS
// ------------------------------------------

export async function seatOf(admin: SupabaseClient, userId: string): Promise<Seat> {
  if (SELF_HOSTED) return { active: true, provider: "self-hosted", until: null, trialUsed: true };

  const { data, error } = await admin
    .from("subscriptions")
    .select("plan, current_period_end, provider, trial_started_at")
    .eq("user_id", userId)
    .maybeSingle();

  // Before migration 0041 the new columns don't exist:
  // read what there is.
  if (error) {
    const { data: basic } = await admin
      .from("subscriptions")
      .select("plan, current_period_end")
      .eq("user_id", userId)
      .maybeSingle();

    return seatFrom(
      basic ? { ...(basic as { plan: string; current_period_end: string | null }), provider: null, trial_started_at: null } : null
    );
  }

  return seatFrom(data as SeatRow | null);
}


// The 7-day trial, once per account. Does nothing if
// the person already has a seat or used their trial.
export async function startSeatTrial(admin: SupabaseClient, userId: string): Promise<boolean> {
  const seat = await seatOf(admin, userId);
  if (seat.active || seat.trialUsed) return false;

  const now = Date.now();

  const { error } = await admin.from("subscriptions").upsert(
    {
      user_id: userId,
      plan: "team",
      provider: "trial",
      current_period_end: new Date(now + TRIAL_DAYS * DAY_MS).toISOString(),
      trial_started_at: new Date(now).toISOString(),
      reminder_sent_at: null,
      updated_at: new Date(now).toISOString(),
    } as never,
    { onConflict: "user_id" }
  );

  return !error;
}


// A month of Pro after a confirmed payment. Safe to
// run twice for the same order (verify and webhook).
export async function activateSeat(
  admin: SupabaseClient,
  input: { userId: string; orderId: string; currency?: string }
): Promise<{ ok: true; alreadyApplied: boolean } | { ok: false; error: string }> {
  const { data: existing } = await admin
    .from("subscriptions")
    .select("current_period_end, provider_subscription_id, trial_started_at")
    .eq("user_id", input.userId)
    .maybeSingle();

  const row = existing as { current_period_end: string | null; provider_subscription_id: string | null; trial_started_at: string | null } | null;

  if (row?.provider_subscription_id === input.orderId) {
    return { ok: true, alreadyApplied: true };
  }

  const { error } = await admin.from("subscriptions").upsert(
    {
      user_id: input.userId,
      plan: "team",
      provider: "razorpay",
      provider_subscription_id: input.orderId,
      current_period_end: paidUntil(row?.current_period_end),
      // Paying counts as having had the trial.
      trial_started_at: row?.trial_started_at ?? new Date().toISOString(),
      shown_currency: input.currency ?? null,
      reminder_sent_at: null,
      updated_at: new Date().toISOString(),
    } as never,
    { onConflict: "user_id" }
  );

  return error ? { ok: false, error: error.message } : { ok: true, alreadyApplied: false };
}


// ------------------------------------------
// PROJECTS
// ------------------------------------------

export async function projectOwnerId(admin: SupabaseClient, projectId: string): Promise<string | null> {
  const { data } = await admin
    .from("project_members")
    .select("user_id")
    .eq("project_id", projectId)
    .eq("role", "owner")
    .limit(1)
    .maybeSingle();

  return (data as { user_id: string } | null)?.user_id ?? null;
}

// Whether a project is a Pro project. False before
// migration 0041.
export async function isProProject(admin: SupabaseClient, projectId: string): Promise<boolean> {
  const { data, error } = await admin.from("projects").select("pro").eq("id", projectId).maybeSingle();
  return !error && Boolean((data as { pro?: boolean } | null)?.pro);
}

export async function setProProject(admin: SupabaseClient, projectId: string, pro: boolean) {
  const { error } = await admin.from("projects").update({ pro } as never).eq("id", projectId);
  return !error;
}

// Still on the old per-project Team plan (paid, or
// the 2-month launch trial), until its period ends.
export async function legacyProjectPlan(admin: SupabaseClient, projectId: string) {
  const { data, error } = await admin
    .from("project_subscriptions")
    .select("plan, current_period_end, provider")
    .eq("project_id", projectId)
    .maybeSingle();

  const row = data as { plan: string; current_period_end: string | null; provider: string | null } | null;

  const active = Boolean(
    !error && row && row.plan === "team" && (!row.current_period_end || new Date(row.current_period_end) > new Date())
  );

  return { active, until: row?.current_period_end ?? null, provider: row?.provider ?? null };
}


// The gate every posting route uses (chat, messages,
// uploads, agent runs, shared code). Starts the trial
// when that's what it takes.
export async function seatGate(admin: SupabaseClient, projectId: string, userId: string): Promise<Gate> {
  if (SELF_HOSTED) return { ok: true };

  const [pro, legacy, seat, ownerId] = await Promise.all([
    isProProject(admin, projectId),
    legacyProjectPlan(admin, projectId),
    seatOf(admin, userId),
    projectOwnerId(admin, projectId),
  ]);

  const gate = gateFor({ pro, legacy: legacy.active, seat, isOwner: ownerId === userId });

  if (gate.ok === "start_trial") {
    const started = await startSeatTrial(admin, userId);
    return started ? { ok: true, trialStarted: true } : { ok: false, reason: "needs_seat", isOwner: ownerId === userId };
  }

  return gate;
}


export const SEAT_REFUSAL =
  "Your 7-day Pro trial has ended. This is a Pro project: buy Pro to keep working in it, or leave the project.";

// A 402 for a posting route, or null when they may post.
export async function seatRefusal(admin: SupabaseClient | null, projectId: string | null, userId: string | null) {
  if (!admin || !projectId || !userId) return null;

  const gate = await seatGate(admin, projectId, userId);
  if (gate.ok) return null;

  return Response.json(
    {
      error: gate.isOwner
        ? "Your Pro has ended. Buy Pro to keep working in this Pro project, or switch the project to Free in Settings → Plan."
        : SEAT_REFUSAL,
      needsSeat: true,
      isOwner: gate.isOwner,
    },
    { status: 402 }
  );
}
