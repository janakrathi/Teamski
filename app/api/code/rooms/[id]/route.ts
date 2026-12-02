import { audit } from "@/lib/audit";

import { can } from "@/lib/plans";

import { openJson } from "@/lib/crypto/secrets";

import { isOnline, type SharedState } from "@/lib/code/shared";

import { admin, fail, loadRoom, namesFor, roleIn, signedIn } from "@/lib/code/server";

type RouteContext = {
  params: Promise<{ id: string }>;
};


// ==========================================
// ONE SHARED SESSION, FOR TEAMMATES
// ==========================================
//
// GET:   the session as the host's app last sent it.
//        Anyone in the project can watch.
// PATCH: { close: true } ends sharing - the host, or
//        an owner or admin of the project.
//

export async function GET(request: Request, context: RouteContext) {
  const { id } = await context.params;

  const { db, user } = await signedIn();

  if (!user) return fail("You must be logged in.", 401);

  const service = admin();

  if (!service) return fail("Shared Teamski Code isn't available on this server.", 503);

  const { room } = await loadRoom(service, id);

  if (!room) return fail("That session is gone.", 404);

  const role = await roleIn(db, room.project_id, user.id);

  if (!can(role, "view")) return fail("You are not in this project.", 403);

  // Nothing new since the version the page has.
  const known = Number(new URL(request.url).searchParams.get("v") ?? "-1");

  const names = await namesFor(service, [room.host_user_id]);

  const online = room.status === "live" && isOnline(room.last_seen_at);

  const meta = {
    id: room.id,
    projectId: room.project_id,
    title: room.title,
    folderName: room.folder_name,
    status: room.status,
    remoteMode: room.remote_mode,
    hostName: names.get(room.host_user_id) ?? "A teammate",
    isHost: room.host_user_id === user.id,
    online,
    version: room.state_version,
    canSend: can(role, "use") && room.status === "live",
    canClose: room.host_user_id === user.id || can(role, "manage_settings"),
  };

  if (known === room.state_version) {
    return Response.json({ room: meta, unchanged: true });
  }

  return Response.json({ room: meta, state: openJson<SharedState>(room.state) });
}


export async function PATCH(request: Request, context: RouteContext) {
  const { id } = await context.params;

  const { db, user } = await signedIn();

  if (!user) return fail("You must be logged in.", 401);

  const service = admin();

  if (!service) return fail("Shared Teamski Code isn't available on this server.", 503);

  const { room } = await loadRoom(service, id);

  if (!room) return fail("That session is gone.", 404);

  const role = await roleIn(db, room.project_id, user.id);

  const body = (await request.json().catch(() => ({}))) as { close?: unknown };

  if (body.close !== true) return fail("Nothing to change.", 400);

  if (room.host_user_id !== user.id && !can(role, "manage_settings")) {
    return fail("Only the person sharing it, or an owner or admin, can end it.", 403);
  }

  if (room.status === "closed" || room.status === "declined") {
    return Response.json({ ok: true });
  }

  await service
    .from("code_rooms")
    .update({ status: room.status === "requested" ? "declined" : "closed", updated_at: new Date().toISOString() } as never)
    .eq("id", room.id);

  await audit({ projectId: room.project_id, actorId: user.id, action: "code.close", target: room.title });

  return Response.json({ ok: true });
}
