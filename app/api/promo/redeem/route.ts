import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";

import { adminClient } from "@/lib/supabase/admin";

import { audit } from "@/lib/audit";

import { can, roleInProject } from "@/lib/plans";

import { seatOf, setProProject } from "@/lib/payments/seats";

import {
  codeProblem,
  normalizeCode,
  promoPeriodEnd,
  type CodeRow,
} from "@/lib/promo/codes";


// ==========================================
// REDEEMING A PROMO CODE
// ==========================================
//
// POST { code, projectId? }: a code (XXXX-XXXX-XXXX-
// XXXX) gives the person Pro for the code's months
// (their own seat - Pro is per person). If they own
// the project they're in, it becomes a Pro project.
// One redemption per code per account, under the
// code's cap and end date. A code never shortens Pro
// they already have. See lib/promo/codes.ts and
// migrations 0040-0041.
//

const uuidRegex =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const missingTable = (error: { code?: string } | null) =>
  error?.code === "42P01" || error?.code === "PGRST205" || error?.code === "PGRST202";

function fail(error: string, status: number) {
  return Response.json({ error }, { status });
}


export async function POST(request: Request) {
  const db = await createClient();

  const {
    data: { user },
  } = await db.auth.getUser();

  if (!user) return fail("Sign in first.", 401);

  const body = (await request.json().catch(() => ({}))) as {
    code?: unknown;
    projectId?: unknown;
  };

  const code = normalizeCode(body.code);

  if (!code) return fail("Type the code exactly as it was given to you.", 400);

  const admin = adminClient() as unknown as SupabaseClient | null;

  if (!admin) return fail("Codes aren't available on this server.", 503);

  const { data: row, error: codeError } = await admin
    .from("promo_codes")
    .select("code, label, months, max_redemptions, redeemed_count, expires_at, active")
    .eq("code", code)
    .maybeSingle();

  if (codeError) {
    return fail(
      missingTable(codeError) ? "Codes aren't set up yet. Try again later." : codeError.message,
      missingTable(codeError) ? 503 : 500
    );
  }

  const problem = codeProblem(row as CodeRow | null);
  if (problem) return fail(problem, 400);

  const promo = row as CodeRow;

  // Once per account.
  const { data: used } = await admin
    .from("promo_redemptions")
    .select("id")
    .eq("code", code)
    .eq("user_id", user.id)
    .limit(1);

  if (used && used.length) {
    return fail("You've already used this code. Each person can use it once.", 409);
  }

  // The project they're in, if they own it, becomes a
  // Pro project.
  const projectId = typeof body.projectId === "string" && uuidRegex.test(body.projectId) ? body.projectId : null;

  const ownsProject = projectId
    ? can(await roleInProject(db as unknown as SupabaseClient, projectId, user.id), "manage_billing")
    : false;

  // Take a place under the cap, atomically.
  const { data: claimed, error: claimError } = await admin.rpc("claim_promo_slot", { p_code: code });

  if (claimError) return fail(claimError.message, 500);
  if (!claimed) return fail("That code has ended or been used the most times it can be.", 400);

  const release = () => admin.rpc("release_promo_slot", { p_code: code }).then(undefined, () => undefined);

  const seat = await seatOf(admin, user.id);
  const periodEnd = promoPeriodEnd(seat.active ? seat.until : null, promo.months);

  const { error: redeemError } = await admin.from("promo_redemptions").insert({
    code,
    user_id: user.id,
    project_id: ownsProject ? projectId : null,
    period_end: periodEnd,
  } as never);

  if (redeemError) {
    await release();
    return fail(
      redeemError.code === "23505" ? "You've already used this code." : redeemError.message,
      redeemError.code === "23505" ? 409 : 500
    );
  }

  // The person's Pro seat. A paid seat keeps its order
  // id; the trial counts as used.
  const { data: existing } = await admin
    .from("subscriptions")
    .select("provider, provider_subscription_id, trial_started_at")
    .eq("user_id", user.id)
    .maybeSingle();

  const before = existing as { provider: string | null; provider_subscription_id: string | null; trial_started_at: string | null } | null;

  const { error: seatError } = await admin.from("subscriptions").upsert(
    {
      user_id: user.id,
      plan: "team",
      provider: before?.provider === "razorpay" && seat.active ? "razorpay" : "promo",
      provider_subscription_id: before?.provider_subscription_id ?? null,
      current_period_end: periodEnd,
      trial_started_at: before?.trial_started_at ?? new Date().toISOString(),
      reminder_sent_at: null,
      updated_at: new Date().toISOString(),
    } as never,
    { onConflict: "user_id" }
  );

  if (seatError) {
    await admin.from("promo_redemptions").delete().eq("code", code).eq("user_id", user.id);
    await release();
    return fail("Couldn't apply the code. Nothing was used up; try again.", 500);
  }

  if (ownsProject && projectId) {
    await setProProject(admin, projectId, true);

    await audit({
      projectId,
      actorId: user.id,
      action: "promo.redeem",
      target: promo.label || code,
      details: { months: promo.months, until: periodEnd },
    });
  }

  return Response.json({
    ok: true,
    label: promo.label,
    months: promo.months,
    until: periodEnd,
    projectNowPro: Boolean(ownsProject),
  });
}
