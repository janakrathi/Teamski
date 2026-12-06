import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";

import { adminClient } from "@/lib/supabase/admin";

import { SELF_HOSTED, TRIAL_DAYS, can, roleInProject } from "@/lib/plans";

import { seatOf, setProProject, startSeatTrial } from "@/lib/payments/seats";

export const dynamic = "force-dynamic";


// ==========================================
// A PROJECT: PRO OR FREE
// ==========================================
//
// POST { projectId, pro }: the owner makes the project
// a Pro project (they need Pro - their 7-day trial
// starts if they haven't had it), or switches it back
// to Free, so people without Pro can keep working in
// it. See lib/payments/seats.ts.
//

const uuidRegex =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  if (SELF_HOSTED) {
    return Response.json({ error: "A self-hosted copy has everything already." }, { status: 404 });
  }

  const db = await createClient();

  const {
    data: { user },
  } = await db.auth.getUser();

  if (!user) return Response.json({ error: "You must be logged in." }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as { projectId?: unknown; pro?: unknown };

  const projectId = typeof body.projectId === "string" ? body.projectId : "";

  if (!uuidRegex.test(projectId) || typeof body.pro !== "boolean") {
    return Response.json({ error: "Which project, and Pro or Free?" }, { status: 400 });
  }

  const role = await roleInProject(db as unknown as SupabaseClient, projectId, user.id);

  if (!can(role, "manage_billing")) {
    return Response.json({ error: "Only the project's owner can change this." }, { status: 403 });
  }

  const admin = adminClient() as unknown as SupabaseClient | null;

  if (!admin) return Response.json({ error: "Not available on this server right now." }, { status: 503 });

  let trialStarted = false;

  if (body.pro) {
    const seat = await seatOf(admin, user.id);

    if (!seat.active) {
      if (seat.trialUsed) {
        return Response.json(
          { error: "Buy Pro first: only people with Pro can make Pro projects.", needsSeat: true },
          { status: 402 }
        );
      }

      trialStarted = await startSeatTrial(admin, user.id);

      if (!trialStarted) {
        return Response.json({ error: "Couldn't start your free trial. Try again." }, { status: 500 });
      }
    }
  }

  if (!(await setProProject(admin, projectId, body.pro))) {
    return Response.json(
      { error: "Couldn't change the project. Run supabase/migrations/0041_pro_seats.sql first." },
      { status: 500 }
    );
  }

  return Response.json({ ok: true, pro: body.pro, trialStarted, trialDays: TRIAL_DAYS });
}
