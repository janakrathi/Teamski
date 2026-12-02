import { cleanDeviceName } from "@/lib/code/shared";

import { NEEDS_MIGRATION, admin, fail, missingTable, namesFor, signedIn } from "@/lib/code/server";


// ==========================================
// TEAMSKI DESKTOP CHECKING IN
// ==========================================
//
// The desktop app calls this every half minute while
// someone is signed in. It keeps the computer on the
// list teammates can start a shared session on, and
// hands back the sessions teammates asked to start
// here, for the owner to accept or decline.
//

export async function POST(request: Request) {
  const { user } = await signedIn();

  if (!user) return fail("Sign in to Teamski first.", 401);

  const service = admin();

  if (!service) return fail("Shared Teamski Code isn't available on this server.", 503);

  const body = (await request.json().catch(() => ({}))) as {
    deviceKey?: unknown;
    name?: unknown;
    platform?: unknown;
    version?: unknown;
  };

  const deviceKey = typeof body.deviceKey === "string" ? body.deviceKey.trim() : "";

  if (!/^[A-Za-z0-9_-]{16,80}$/.test(deviceKey)) {
    return fail("This copy of Teamski needs updating.", 400);
  }

  const now = new Date().toISOString();

  const { data: device, error } = await service
    .from("code_devices")
    .upsert(
      {
        user_id: user.id,
        device_key: deviceKey,
        name: cleanDeviceName(body.name),
        platform: typeof body.platform === "string" ? body.platform.slice(0, 20) : "",
        app_version: typeof body.version === "string" ? body.version.slice(0, 20) : "",
        last_seen_at: now,
      } as never,
      { onConflict: "user_id,device_key" }
    )
    .select("id")
    .single();

  if (error || !device) {
    return Response.json(missingTable(error) ? NEEDS_MIGRATION : { error: error?.message ?? "Couldn't check in." }, {
      status: missingTable(error) ? 400 : 500,
    });
  }

  const deviceId = (device as { id: string }).id;

  // Requests from the last day that are still waiting.
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const { data: requested } = await service
    .from("code_rooms")
    .select("id, project_id, requested_by, title, created_at")
    .eq("device_id", deviceId)
    .eq("host_user_id", user.id)
    .eq("status", "requested")
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(10);

  const rows = (requested ?? []) as { id: string; project_id: string; requested_by: string | null; title: string; created_at: string }[];

  const names = await namesFor(service, rows.map((row) => row.requested_by));

  const { data: projects } = rows.length
    ? await service.from("projects").select("id, name").in("id", [...new Set(rows.map((row) => row.project_id))])
    : { data: [] };

  const projectNames = new Map(((projects ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]));

  return Response.json({
    deviceId,
    requests: rows.map((row) => ({
      roomId: row.id,
      projectId: row.project_id,
      projectName: projectNames.get(row.project_id) ?? "a project",
      requestedBy: (row.requested_by && names.get(row.requested_by)) || "A teammate",
      title: row.title,
      createdAt: row.created_at,
    })),
  });
}
