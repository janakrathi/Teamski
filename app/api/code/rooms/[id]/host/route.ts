import { audit } from "@/lib/audit";

import { can } from "@/lib/plans";

import { openSecret, sealJson } from "@/lib/crypto/secrets";

import { cleanState, folderName } from "@/lib/code/shared";

import { admin, fail, loadRoom, roleIn, signedIn } from "@/lib/code/server";

type RouteContext = {
  params: Promise<{ id: string }>;
};


// ==========================================
// THE HOST'S APP, IN SYNC
// ==========================================
//
// About once a second while a session is shared, the
// host's app sends what changed and gets back
// teammates' requests it hasn't seen. Only the host,
// from the computer the session runs on, may call it.
//
// It also answers a teammate's request to start a
// session here (accept / decline) and ends sharing.
//

export async function POST(request: Request, context: RouteContext) {
  const { id } = await context.params;

  const { db, user } = await signedIn();

  if (!user) return fail("Sign in to Teamski first.", 401);

  const service = admin();

  if (!service) return fail("Shared Teamski Code isn't available on this server.", 503);

  const { room } = await loadRoom(service, id);

  const body = (await request.json().catch(() => ({}))) as {
    deviceId?: unknown;
    after?: unknown;
    state?: unknown;
    accept?: { folder?: unknown; title?: unknown };
    decline?: unknown;
    close?: unknown;
    remoteMode?: unknown;
  };

  if (!room || room.host_user_id !== user.id || room.device_id !== body.deviceId) {
    return fail("This session isn't shared from this computer.", 404);
  }

  const done = room.status === "closed" || room.status === "declined";

  if (done) return Response.json({ status: room.status, messages: [] });

  // Someone removed from the project (or made a
  // viewer) stops sharing into it.
  const role = await roleIn(db, room.project_id, user.id);

  if (!can(role, "use")) {
    await service.from("code_rooms").update({ status: "closed", updated_at: new Date().toISOString() } as never).eq("id", room.id);
    return Response.json({ status: "closed", messages: [] });
  }

  const now = new Date().toISOString();

  if (body.decline === true || body.close === true) {
    const status = room.status === "requested" ? "declined" : "closed";

    await service.from("code_rooms").update({ status, updated_at: now } as never).eq("id", room.id);

    if (status === "closed") {
      await audit({ projectId: room.project_id, actorId: user.id, action: "code.close", target: room.title });
    }

    return Response.json({ status, messages: [] });
  }

  const patch: Record<string, unknown> = { last_seen_at: now };

  if (room.status === "requested") {
    if (!body.accept) return Response.json({ status: "requested", messages: [] });

    patch.status = "live";
    patch.folder_name = folderName(body.accept.folder);

    if (typeof body.accept.title === "string" && body.accept.title.trim()) {
      patch.title = body.accept.title.trim().slice(0, 120);
    }
  }

  if (body.remoteMode === "ask" || body.remoteMode === "auto-edit") {
    patch.remote_mode = body.remoteMode;
  }

  if (body.state !== undefined) {
    const state = cleanState(body.state);

    if (state) {
      patch.state = sealJson(state);
      patch.state_version = room.state_version + 1;
      patch.updated_at = now;
    }
  }

  const { error } = await service.from("code_rooms").update(patch as never).eq("id", room.id);

  if (error) return fail(error.message, 500);

  // Requests the app hasn't picked up yet.
  const after = typeof body.after === "number" && Number.isFinite(body.after) ? body.after : 0;

  const { data: messages } = await service
    .from("code_room_messages")
    .select("id, author_name, body")
    .eq("room_id", room.id)
    .gt("id", after)
    .order("id", { ascending: true })
    .limit(20);

  return Response.json({
    status: (patch.status as string | undefined) ?? room.status,
    remoteMode: (patch.remote_mode as string | undefined) ?? room.remote_mode,
    messages: ((messages ?? []) as { id: number; author_name: string; body: string }[]).map((message) => ({
      id: message.id,
      author: message.author_name,
      text: openSecret(message.body) ?? "",
    })),
  });
}
