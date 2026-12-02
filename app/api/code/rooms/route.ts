import { audit } from "@/lib/audit";

import { can } from "@/lib/plans";

import { folderName } from "@/lib/code/shared";

import { NEEDS_MIGRATION, admin, fail, missingTable, roleIn, signedIn, uuidRegex } from "@/lib/code/server";


// ==========================================
// SHARING A TEAMSKI CODE SESSION
// ==========================================
//
// GET:  the projects this person can share into
//       (where they may use the agent).
// POST: the host's app shares a session it is running
//       with one of those projects.
//

export async function GET() {
  const { db, user } = await signedIn();

  if (!user) return fail("Sign in to Teamski first.", 401);

  const { data, error } = await db
    .from("project_members")
    .select("role, projects ( id, name )")
    .eq("user_id", user.id);

  if (error) return fail(error.message, 500);

  type Row = { role: string; projects: { id: string; name: string } | { id: string; name: string }[] | null };

  const projects = ((data ?? []) as unknown as Row[])
    .filter((row) => can(row.role as never, "use"))
    .map((row) => (Array.isArray(row.projects) ? row.projects[0] : row.projects))
    .filter((project): project is { id: string; name: string } => Boolean(project))
    .sort((a, b) => a.name.localeCompare(b.name));

  return Response.json({ projects });
}


export async function POST(request: Request) {
  const { db, user } = await signedIn();

  if (!user) return fail("Sign in to Teamski first.", 401);

  const service = admin();

  if (!service) return fail("Shared Teamski Code isn't available on this server.", 503);

  const body = (await request.json().catch(() => ({}))) as {
    projectId?: unknown;
    deviceId?: unknown;
    title?: unknown;
    folder?: unknown;
    remoteMode?: unknown;
  };

  const projectId = typeof body.projectId === "string" ? body.projectId : "";
  const deviceId = typeof body.deviceId === "string" ? body.deviceId : "";

  if (!uuidRegex.test(projectId) || !uuidRegex.test(deviceId)) {
    return fail("Pick a project to share with.", 400);
  }

  const role = await roleIn(db, projectId, user.id);

  if (!can(role, "use")) {
    return fail("You can only share with projects where you can use the agent.", 403);
  }

  // The computer has to be this person's own.
  const { data: device, error: deviceError } = await service
    .from("code_devices")
    .select("id")
    .eq("id", deviceId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (deviceError) {
    return Response.json(missingTable(deviceError) ? NEEDS_MIGRATION : { error: deviceError.message }, {
      status: missingTable(deviceError) ? 400 : 500,
    });
  }

  if (!device) return fail("This computer isn't checked in yet. Wait a few seconds and try again.", 400);

  const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 120) : "Shared session";

  const now = new Date().toISOString();

  const { data: room, error } = await service
    .from("code_rooms")
    .insert({
      project_id: projectId,
      host_user_id: user.id,
      device_id: deviceId,
      title,
      folder_name: folderName(body.folder),
      status: "live",
      remote_mode: body.remoteMode === "auto-edit" ? "auto-edit" : "ask",
      last_seen_at: now,
    } as never)
    .select("id")
    .single();

  if (error || !room) return fail(error?.message ?? "Couldn't share the session.", 500);

  await audit({ projectId, actorId: user.id, action: "code.share", target: title });

  return Response.json({ roomId: (room as { id: string }).id });
}
