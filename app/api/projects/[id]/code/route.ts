import { audit } from "@/lib/audit";

import { can } from "@/lib/plans";

import { ONLINE_MS, isOnline } from "@/lib/code/shared";

import { NEEDS_MIGRATION, admin, fail, missingTable, namesFor, roleIn, signedIn, uuidRegex } from "@/lib/code/server";

type RouteContext = {
  params: Promise<{ id: string }>;
};


// ==========================================
// A PROJECT'S SHARED TEAMSKI CODE
// ==========================================
//
// GET:  the project's shared sessions, and the
//       teammates' computers that are online now and
//       could run a new one.
// POST: ask a teammate (or yourself) to start a
//       session on one of those computers. Their app
//       asks them to accept and pick the folder.
//

export async function GET(_request: Request, context: RouteContext) {
  const { id: projectId } = await context.params;

  const { db, user } = await signedIn();

  if (!user) return fail("You must be logged in.", 401);

  if (!uuidRegex.test(projectId)) return fail("That project doesn't exist.", 404);

  const role = await roleIn(db, projectId, user.id);

  if (!can(role, "view")) return fail("You are not in this project.", 403);

  const service = admin();

  if (!service) return fail("Shared Teamski Code isn't available on this server.", 503);

  const recent = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const { data: rooms, error } = await service
    .from("code_rooms")
    .select("id, host_user_id, requested_by, title, folder_name, status, last_seen_at, updated_at, device_id")
    .eq("project_id", projectId)
    .gte("updated_at", recent)
    .order("updated_at", { ascending: false })
    .limit(30);

  if (error) {
    return Response.json(missingTable(error) ? NEEDS_MIGRATION : { error: error.message }, {
      status: missingTable(error) ? 400 : 500,
    });
  }

  type RoomRow = {
    id: string;
    host_user_id: string;
    requested_by: string | null;
    title: string;
    folder_name: string;
    status: string;
    last_seen_at: string | null;
    updated_at: string;
    device_id: string;
  };

  const roomRows = ((rooms ?? []) as RoomRow[]).filter(
    (room) => room.status === "live" || room.status === "requested" || room.status === "closed"
  );

  // Computers of people here who can use the agent.
  // The caller is in the project (checked above), so
  // its member list is read with the server's client.
  const { data: members } = await service
    .from("project_members")
    .select("user_id, role")
    .eq("project_id", projectId);

  const hosts = ((members ?? []) as { user_id: string; role: string }[])
    .filter((member) => can(member.role as never, "use"))
    .map((member) => member.user_id);

  const onlineSince = new Date(Date.now() - ONLINE_MS).toISOString();

  const { data: devices } = hosts.length
    ? await service
        .from("code_devices")
        .select("id, user_id, name, platform, last_seen_at")
        .in("user_id", hosts)
        .gte("last_seen_at", onlineSince)
        .order("last_seen_at", { ascending: false })
    : { data: [] };

  const deviceRows = (devices ?? []) as { id: string; user_id: string; name: string; platform: string; last_seen_at: string }[];

  const names = await namesFor(service, [
    ...roomRows.map((room) => room.host_user_id),
    ...roomRows.map((room) => room.requested_by),
    ...deviceRows.map((device) => device.user_id),
  ]);

  return Response.json({
    canStart: can(role, "use"),
    rooms: roomRows.map((room) => ({
      id: room.id,
      title: room.title,
      folderName: room.folder_name,
      status: room.status,
      hostName: names.get(room.host_user_id) ?? "A teammate",
      isHost: room.host_user_id === user.id,
      requestedBy: room.requested_by ? (names.get(room.requested_by) ?? "A teammate") : null,
      online: room.status === "live" && isOnline(room.last_seen_at),
      updatedAt: room.updated_at,
    })),
    devices: deviceRows.map((device) => ({
      id: device.id,
      name: device.name,
      platform: device.platform,
      ownerName: names.get(device.user_id) ?? "A teammate",
      isMine: device.user_id === user.id,
    })),
  });
}


export async function POST(request: Request, context: RouteContext) {
  const { id: projectId } = await context.params;

  const { db, user } = await signedIn();

  if (!user) return fail("You must be logged in.", 401);

  if (!uuidRegex.test(projectId)) return fail("That project doesn't exist.", 404);

  const role = await roleIn(db, projectId, user.id);

  if (!can(role, "use")) return fail("Only members who can use the agent can start a session.", 403);

  const service = admin();

  if (!service) return fail("Shared Teamski Code isn't available on this server.", 503);

  const body = (await request.json().catch(() => ({}))) as { deviceId?: unknown; title?: unknown };

  const deviceId = typeof body.deviceId === "string" ? body.deviceId : "";

  if (!uuidRegex.test(deviceId)) return fail("Pick a computer to start on.", 400);

  const { data: device } = await service
    .from("code_devices")
    .select("id, user_id, name, last_seen_at")
    .eq("id", deviceId)
    .maybeSingle();

  const found = device as { id: string; user_id: string; name: string; last_seen_at: string } | null;

  if (!found || !isOnline(found.last_seen_at)) {
    return fail("That computer isn't online. Ask its owner to open Teamski.", 409);
  }

  // Its owner has to be in this project, and able to
  // use the agent here.
  const ownerRole = await roleIn(service, projectId, found.user_id);

  if (!can(ownerRole, "use")) return fail("That computer's owner can't run the agent in this project.", 403);

  // Don't pile requests on one computer.
  const { count } = await service
    .from("code_rooms")
    .select("id", { count: "exact", head: true })
    .eq("device_id", found.id)
    .eq("status", "requested");

  if ((count ?? 0) >= 3) {
    return fail("That computer already has requests waiting. Ask its owner to answer them first.", 429);
  }

  const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 120) : "Shared session";

  const { data: room, error } = await service
    .from("code_rooms")
    .insert({
      project_id: projectId,
      host_user_id: found.user_id,
      device_id: found.id,
      requested_by: user.id,
      title,
      status: "requested",
    } as never)
    .select("id")
    .single();

  if (error || !room) return fail(error?.message ?? "Couldn't send the request.", 500);

  await audit({ projectId, actorId: user.id, action: "code.request", target: title, details: { device: found.name } });

  return Response.json({ roomId: (room as { id: string }).id });
}
