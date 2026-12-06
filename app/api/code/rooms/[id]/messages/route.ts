import { can } from "@/lib/plans";

import { sealSecret } from "@/lib/crypto/secrets";

import { seatRefusal } from "@/lib/payments/seats";

import { cleanRequest, isOnline } from "@/lib/code/shared";

import { admin, fail, loadRoom, namesFor, roleIn, signedIn } from "@/lib/code/server";

type RouteContext = {
  params: Promise<{ id: string }>;
};


// ==========================================
// A TEAMMATE'S REQUEST TO A SHARED SESSION
// ==========================================
//
// Queued for the host's app, which gives it to the
// agent when it's free. The agent still asks the host
// before each change it makes for it.
//

export async function POST(request: Request, context: RouteContext) {
  const { id } = await context.params;

  const { db, user } = await signedIn();

  if (!user) return fail("You must be logged in.", 401);

  const service = admin();

  if (!service) return fail("Shared Teamski Code isn't available on this server.", 503);

  const { room } = await loadRoom(service, id);

  if (!room) return fail("That session is gone.", 404);

  const role = await roleIn(db, room.project_id, user.id);

  if (!can(role, "use")) {
    return fail(role ? "Viewers can watch, but not send requests." : "You are not in this project.", 403);
  }

  if (room.status !== "live") return fail("This session isn't shared any more.", 409);

  // A Pro project needs a Pro seat (lib/payments/seats.ts).
  const noSeat = await seatRefusal(service, room.project_id, user.id);
  if (noSeat) return noSeat;

  if (!isOnline(room.last_seen_at)) {
    return fail("The computer running this session is offline. Try again when it's back.", 409);
  }

  const body = (await request.json().catch(() => ({}))) as { text?: unknown };

  const text = cleanRequest(body.text);

  if (!text) return fail("Write a request first.", 400);

  const sealed = sealSecret(text);

  if (!sealed) return fail("Requests can't be stored safely on this server.", 503);

  const names = await namesFor(service, [user.id]);

  const { error } = await service.from("code_room_messages").insert({
    room_id: room.id,
    author_id: user.id,
    author_name: names.get(user.id) ?? "A teammate",
    body: sealed,
  } as never);

  if (error) return fail(error.message, 500);

  return Response.json({ ok: true });
}
