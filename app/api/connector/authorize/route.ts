import { createClient } from "@/lib/supabase/server";

import { checkAuthorizeRequest, issueCode } from "@/lib/connector/oauth";

import { publicOrigin } from "@/lib/connector/http";

import { roleInProject } from "@/lib/plans";

import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";


// ==========================================
// THE PERSON PRESSED ALLOW (OR CANCEL)
// ==========================================
//
// The consent form on /connect posts here. Signed in
// by cookie, so it must come from our own page: the
// Origin check stops another site from submitting the
// form on someone's behalf.
//

function backTo(redirectUri: string, params: Record<string, string | null>) {
  const url = new URL(redirectUri);

  for (const [key, value] of Object.entries(params)) {
    if (value !== null) {
      url.searchParams.set(key, value);
    }
  }

  return Response.redirect(url.toString(), 303);
}


export async function POST(request: Request) {
  const origin = request.headers.get("origin");

  if (origin && origin !== publicOrigin(request) && origin !== new URL(request.url).origin) {
    return new Response("This form has to be sent from Teamski.", { status: 403 });
  }

  const form = new URLSearchParams(await request.text());

  const checked = await checkAuthorizeRequest(form);

  if (!checked.ok) {
    return new Response(checked.error, { status: 400 });
  }

  const { request: auth } = checked;

  const issuer = publicOrigin(request);

  if (form.get("decision") !== "allow") {
    return backTo(auth.redirectUri, {
      error: "access_denied",
      state: auth.state,
      iss: issuer,
    });
  }

  const db = await createClient();

  const {
    data: { user },
  } = await db.auth.getUser();

  if (!user) {
    return new Response("Sign in to Teamski and try again.", { status: 401 });
  }

  const projectId = form.get("project_id") ?? "";

  // The person's own client, so RLS also has a say.
  const role = await roleInProject(db, projectId, user.id);

  if (!role) {
    return new Response("You are not a member of that project.", { status: 403 });
  }

  try {
    const { code } = await issueCode({ request: auth, userId: user.id, projectId });

    await audit({
      projectId,
      actorId: user.id,
      action: "connector.connect",
      target: auth.client.client_name,
      details: { redirect_host: new URL(auth.redirectUri).host },
    });

    return backTo(auth.redirectUri, { code, state: auth.state, iss: issuer });
  } catch (cause) {
    console.error("[connector] authorize:", cause);

    return backTo(auth.redirectUri, {
      error: "server_error",
      state: auth.state,
      iss: issuer,
    });
  }
}
