import { createClient } from "@/lib/supabase/server";

import { listGrants, revokeGrant } from "@/lib/connector/oauth";

import { mcpUrl } from "@/lib/connector/http";

import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";


// ==========================================
// YOUR CONNECTED AI APPS
// ==========================================
//
// What you have connected (app, project, last used),
// the address to paste into a new one, and a way to
// cut any of them off.
//

async function signedIn() {
  const db = await createClient();

  const {
    data: { user },
  } = await db.auth.getUser();

  return user;
}


export async function GET(request: Request) {
  const user = await signedIn();

  if (!user) {
    return Response.json({ error: "You must be logged in." }, { status: 401 });
  }

  try {
    return Response.json({
      url: mcpUrl(request),
      grants: await listGrants(user.id),
    });
  } catch {
    // Before migration 0038 there are no tables yet.
    return Response.json({ url: mcpUrl(request), grants: [] });
  }
}


export async function DELETE(request: Request) {
  const user = await signedIn();

  if (!user) {
    return Response.json({ error: "You must be logged in." }, { status: 401 });
  }

  const id = new URL(request.url).searchParams.get("id") ?? "";

  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return Response.json({ error: "A valid id is required." }, { status: 400 });
  }

  const revoked = await revokeGrant(user.id, id);

  if (!revoked) {
    return Response.json({ error: "That connection was not found." }, { status: 404 });
  }

  await audit({
    projectId: revoked.project_id,
    actorId: user.id,
    action: "connector.disconnect",
  });

  return Response.json({ grants: await listGrants(user.id) });
}
