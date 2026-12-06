import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";

import { adminClient } from "@/lib/supabase/admin";

import { audit } from "@/lib/audit";

import { INCLUDED_MEMBERS, can, roleInProject } from "@/lib/plans";

import {
  codeProblem,
  isPaidAndActive,
  normalizeCode,
  promoPeriodEnd,
  type CodeRow,
} from "@/lib/promo/codes";


// ==========================================
// REDEEMING A PROMO CODE
// ==========================================
//
// POST { code, projectId }: the project's owner turns
// a code (XXXX-XXXX-XXXX-XXXX) into the Team plan, free
// for the code's months. One redemption per code per
// account and per project, under the code's cap and
// end date. A project already paying keeps its paid
// plan. See lib/promo/codes.ts and migration 0040.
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
  const projectId = typeof body.projectId === "string" ? body.projectId : "";

  if (!code) return fail("Type the code exactly as it was given to you.", 400);
  if (!uuidRegex.test(projectId)) return fail("Open the project you want to upgrade first.", 400);

  const role = await roleInProject(db as unknown as SupabaseClient, projectId, user.id);

  if (!can(role, "manage_billing")) {
    return fail("Only the project's owner can use a code on it.", 403);
  }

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

  // Once per account, once per project.
  const { data: used } = await admin
    .from("promo_redemptions")
    .select("user_id, project_id")
    .eq("code", code)
    .or(`user_id.eq.${user.id},project_id.eq.${projectId}`)
    .limit(1);

  if (used && used.length) {
    const first = used[0] as { user_id: string };
    return fail(
      first.user_id === user.id
        ? "You've already used this code. Each person can use it once."
        : "This project already got this code's offer.",
      409
    );
  }

  const { data: existing } = await admin
    .from("project_subscriptions")
    .select("provider, current_period_end")
    .eq("project_id", projectId)
    .maybeSingle();

  const sub = existing as { provider: string | null; current_period_end: string | null } | null;

  if (isPaidAndActive(sub)) {
    return fail("This project is already on the paid Team plan, so it doesn't need a code.", 409);
  }

  // Take a place under the cap, atomically.
  const { data: claimed, error: claimError } = await admin.rpc("claim_promo_slot", { p_code: code });

  if (claimError) return fail(claimError.message, 500);
  if (!claimed) return fail("That code has ended or been used the most times it can be.", 400);

  const release = () => admin.rpc("release_promo_slot", { p_code: code }).then(undefined, () => undefined);

  const periodEnd = promoPeriodEnd(sub?.current_period_end, promo.months);

  const { error: redeemError } = await admin.from("promo_redemptions").insert({
    code,
    user_id: user.id,
    project_id: projectId,
    period_end: periodEnd,
  } as never);

  if (redeemError) {
    await release();
    // Two clicks at once: the unique keys stop the
    // second one.
    return fail(
      redeemError.code === "23505" ? "This code was already used here." : redeemError.message,
      redeemError.code === "23505" ? 409 : 500
    );
  }

  const { error: planError } = await admin.from("project_subscriptions").upsert(
    {
      project_id: projectId,
      owner_id: user.id,
      plan: "team",
      current_period_end: periodEnd,
      provider: "promo",
      included_members: INCLUDED_MEMBERS,
      extra_members: 0,
      reminder_sent_at: null,
      updated_at: new Date().toISOString(),
    } as never,
    { onConflict: "project_id" }
  );

  if (planError) {
    await admin.from("promo_redemptions").delete().eq("code", code).eq("user_id", user.id);
    await release();
    return fail("Couldn't apply the code. Nothing was used up; try again.", 500);
  }

  await audit({
    projectId,
    actorId: user.id,
    action: "promo.redeem",
    target: code,
    details: { months: promo.months, until: periodEnd },
  });

  return Response.json({
    ok: true,
    label: promo.label,
    months: promo.months,
    until: periodEnd,
  });
}
