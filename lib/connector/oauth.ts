import "server-only";

import { randomUUID } from "node:crypto";

import { adminClient } from "@/lib/supabase/admin";

import { roleInProject, type ProjectRole } from "@/lib/plans";

import {
  hashToken,
  newToken,
  pkceMatches,
  validRedirect,
} from "./shared";


// ==========================================
// SIGNING AN AI APP IN TO ONE PROJECT
// ==========================================
//
// OAuth 2.1 with PKCE, the way Claude's custom
// connectors (and other MCP clients) expect it:
//
//   1. The app registers itself (dynamic client
//      registration) and gets a client_id.
//   2. The person is sent to /connect, signs in to
//      Teamski if needed, picks a project and allows.
//   3. The app swaps the one-time code for an access
//      token, and later swaps refresh tokens for new
//      ones.
//
// Every token belongs to a grant - one person, one
// app, one project. Revoking the grant, or the person
// leaving the project, stops every token at once.
//

export const ACCESS_TTL_SECONDS = 60 * 60;

const REFRESH_TTL_MS = 60 * 24 * 60 * 60 * 1000;

const CODE_TTL_MS = 5 * 60 * 1000;


function db() {
  const admin = adminClient();

  if (!admin) {
    throw new Error("The server is missing SUPABASE_SERVICE_ROLE_KEY.");
  }

  return admin;
}


// ------------------------------------------
// CLIENTS
// ------------------------------------------

export type ConnectorClient = {
  client_id: string;
  client_name: string;
  redirect_uris: string[];
};


export async function registerClient(body: unknown) {
  const input = (body ?? {}) as {
    client_name?: unknown;
    redirect_uris?: unknown;
  };

  const uris = Array.isArray(input.redirect_uris)
    ? input.redirect_uris
    : [];

  if (
    uris.length === 0 ||
    uris.length > 5 ||
    !uris.every(validRedirect)
  ) {
    return {
      error: "invalid_redirect_uri",
      error_description:
        "Give one to five redirect_uris, each https (or http to localhost).",
    } as const;
  }

  const name =
    typeof input.client_name === "string"
      ? input.client_name.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 80)
      : "";

  const client: ConnectorClient = {
    client_id: `tsc_${randomUUID()}`,
    client_name: name || "An AI app",
    redirect_uris: uris as string[],
  };

  const { error } = await db()
    .from("connector_clients")
    .insert(client as never);

  if (error) {
    console.error("[connector] register:", error.message);

    return {
      error: "server_error",
      error_description: "Could not register the app.",
    } as const;
  }

  return { client };
}


export async function getClient(clientId: string) {
  if (!/^tsc_[0-9a-f-]{36}$/.test(clientId)) {
    return null;
  }

  const { data } = await db()
    .from("connector_clients")
    .select("client_id, client_name, redirect_uris")
    .eq("client_id", clientId)
    .maybeSingle();

  return (data as ConnectorClient | null) ?? null;
}


// ------------------------------------------
// THE AUTHORISATION REQUEST
// ------------------------------------------
//
// Checked twice: when the consent page is drawn and
// again when the person allows, since the form could
// be replayed with other values.
//

export type AuthorizeRequest = {
  client: ConnectorClient;
  redirectUri: string;
  codeChallenge: string;
  state: string | null;
};


export async function checkAuthorizeRequest(
  params: URLSearchParams | Record<string, string | undefined>
): Promise<
  | { ok: true; request: AuthorizeRequest }
  | { ok: false; error: string }
> {
  const get = (key: string) =>
    params instanceof URLSearchParams
      ? params.get(key) ?? ""
      : params[key] ?? "";

  if (get("response_type") !== "code") {
    return { ok: false, error: "This sign-in link is not one Teamski understands (response_type must be code)." };
  }

  const client = await getClient(get("client_id"));

  if (!client) {
    return { ok: false, error: "The app asking to connect is not registered. Remove the connector and add it again." };
  }

  const redirectUri = get("redirect_uri");

  if (!client.redirect_uris.includes(redirectUri)) {
    return { ok: false, error: "The app asked to send you back to an address it did not register." };
  }

  const challenge = get("code_challenge");

  if (
    get("code_challenge_method") !== "S256" ||
    !/^[A-Za-z0-9_-]{43}$/.test(challenge)
  ) {
    return { ok: false, error: "The app did not use a secure sign-in (PKCE with S256)." };
  }

  const state = get("state");

  return {
    ok: true,
    request: {
      client,
      redirectUri,
      codeChallenge: challenge,
      state: state ? state.slice(0, 500) : null,
    },
  };
}


// ------------------------------------------
// ALLOWING: A GRANT AND A ONE-TIME CODE
// ------------------------------------------

export async function issueCode(options: {
  request: AuthorizeRequest;
  userId: string;
  projectId: string;
}) {
  const admin = db();

  const { data: grant, error } = await admin
    .from("connector_grants")
    .insert({
      client_id: options.request.client.client_id,
      user_id: options.userId,
      project_id: options.projectId,
    } as never)
    .select("id")
    .single();

  if (error || !grant) {
    throw new Error(error?.message ?? "Could not save the connection.");
  }

  const code = newToken("tscode");

  const { error: codeError } = await admin
    .from("connector_codes")
    .insert({
      code_hash: hashToken(code),
      grant_id: (grant as { id: string }).id,
      redirect_uri: options.request.redirectUri,
      code_challenge: options.request.codeChallenge,
      expires_at: new Date(Date.now() + CODE_TTL_MS).toISOString(),
    } as never);

  if (codeError) {
    throw new Error(codeError.message);
  }

  return { code, grantId: (grant as { id: string }).id };
}


// ------------------------------------------
// TOKENS
// ------------------------------------------

type TokenError = {
  error: "invalid_grant" | "invalid_request" | "invalid_client" | "server_error";
  error_description: string;
};


async function issueTokens(grantId: string) {
  const access = newToken("tsk_at");
  const refresh = newToken("tsk_rt");

  const now = Date.now();

  const { error } = await db()
    .from("connector_tokens")
    .insert([
      {
        token_hash: hashToken(access),
        grant_id: grantId,
        kind: "access",
        expires_at: new Date(now + ACCESS_TTL_SECONDS * 1000).toISOString(),
      },
      {
        token_hash: hashToken(refresh),
        grant_id: grantId,
        kind: "refresh",
        expires_at: new Date(now + REFRESH_TTL_MS).toISOString(),
      },
    ] as never);

  if (error) {
    throw new Error(error.message);
  }

  return {
    access_token: access,
    token_type: "Bearer",
    expires_in: ACCESS_TTL_SECONDS,
    refresh_token: refresh,
  };
}


async function liveGrant(grantId: string, clientId: string) {
  const { data } = await db()
    .from("connector_grants")
    .select("id, client_id, revoked_at")
    .eq("id", grantId)
    .maybeSingle();

  const grant = data as
    | { id: string; client_id: string; revoked_at: string | null }
    | null;

  return grant && !grant.revoked_at && grant.client_id === clientId
    ? grant
    : null;
}


export async function exchangeCode(form: URLSearchParams): Promise<
  ReturnType<typeof issueTokens> | TokenError
> {
  const code = form.get("code") ?? "";
  const verifier = form.get("code_verifier") ?? "";
  const clientId = form.get("client_id") ?? "";
  const redirectUri = form.get("redirect_uri") ?? "";

  if (!code || !verifier || !clientId) {
    return { error: "invalid_request", error_description: "code, code_verifier and client_id are required." };
  }

  // Claim the code in one statement, so two requests
  // racing with the same code cannot both win.

  const { data, error } = await db()
    .from("connector_codes")
    .update({ used_at: new Date().toISOString() } as never)
    .eq("code_hash", hashToken(code))
    .is("used_at", null)
    .select("grant_id, redirect_uri, code_challenge, expires_at")
    .maybeSingle();

  const row = data as
    | { grant_id: string; redirect_uri: string; code_challenge: string; expires_at: string }
    | null;

  if (error || !row) {
    return { error: "invalid_grant", error_description: "That code is unknown or was already used." };
  }

  if (new Date(row.expires_at).getTime() < Date.now()) {
    return { error: "invalid_grant", error_description: "That code has expired. Connect again." };
  }

  if (redirectUri && redirectUri !== row.redirect_uri) {
    return { error: "invalid_grant", error_description: "redirect_uri does not match." };
  }

  if (!pkceMatches(verifier, row.code_challenge)) {
    return { error: "invalid_grant", error_description: "code_verifier does not match." };
  }

  if (!(await liveGrant(row.grant_id, clientId))) {
    return { error: "invalid_grant", error_description: "This connection was removed." };
  }

  return issueTokens(row.grant_id);
}


export async function refreshTokens(form: URLSearchParams): Promise<
  ReturnType<typeof issueTokens> | TokenError
> {
  const refresh = form.get("refresh_token") ?? "";
  const clientId = form.get("client_id") ?? "";

  if (!refresh || !clientId) {
    return { error: "invalid_request", error_description: "refresh_token and client_id are required." };
  }

  // Rotate: a refresh token works once.

  const { data, error } = await db()
    .from("connector_tokens")
    .update({ used_at: new Date().toISOString() } as never)
    .eq("token_hash", hashToken(refresh))
    .eq("kind", "refresh")
    .is("used_at", null)
    .select("grant_id, expires_at")
    .maybeSingle();

  const row = data as { grant_id: string; expires_at: string } | null;

  if (error || !row || new Date(row.expires_at).getTime() < Date.now()) {
    return { error: "invalid_grant", error_description: "That refresh token is not valid. Connect again." };
  }

  if (!(await liveGrant(row.grant_id, clientId))) {
    return { error: "invalid_grant", error_description: "This connection was removed." };
  }

  return issueTokens(row.grant_id);
}


// ------------------------------------------
// WHO IS CALLING
// ------------------------------------------
//
// From the bearer token: the person, the project, and
// their role in it right now - not when they connected.
// Someone removed from the project loses access on
// their next call.
//

export type Caller = {
  grantId: string;
  userId: string;
  projectId: string;
  role: ProjectRole;
};


export async function callerFromToken(token: string): Promise<Caller | null> {
  const admin = db();

  const { data: tokenRow } = await admin
    .from("connector_tokens")
    .select("grant_id, expires_at")
    .eq("token_hash", hashToken(token))
    .eq("kind", "access")
    .maybeSingle();

  const row = tokenRow as { grant_id: string; expires_at: string } | null;

  if (!row || new Date(row.expires_at).getTime() < Date.now()) {
    return null;
  }

  const { data: grantRow } = await admin
    .from("connector_grants")
    .select("id, user_id, project_id, revoked_at, last_used_at")
    .eq("id", row.grant_id)
    .maybeSingle();

  const grant = grantRow as {
    id: string;
    user_id: string;
    project_id: string;
    revoked_at: string | null;
    last_used_at: string | null;
  } | null;

  if (!grant || grant.revoked_at) {
    return null;
  }

  const role = await roleInProject(admin, grant.project_id, grant.user_id);

  if (!role) {
    return null;
  }

  // Note when it was last used, at most every few
  // minutes, so Settings can show it without a write
  // per tool call.

  const last = grant.last_used_at ? new Date(grant.last_used_at).getTime() : 0;

  if (Date.now() - last > 5 * 60 * 1000) {
    void admin
      .from("connector_grants")
      .update({ last_used_at: new Date().toISOString() } as never)
      .eq("id", grant.id)
      .then(() => undefined);
  }

  return {
    grantId: grant.id,
    userId: grant.user_id,
    projectId: grant.project_id,
    role,
  };
}


// ------------------------------------------
// SEEING AND REMOVING CONNECTIONS
// ------------------------------------------

export async function listGrants(userId: string) {
  const { data } = await db()
    .from("connector_grants")
    .select("id, project_id, created_at, last_used_at, connector_clients(client_name), projects(name)")
    .eq("user_id", userId)
    .is("revoked_at", null)
    .order("created_at", { ascending: false });

  type Row = {
    id: string;
    project_id: string;
    created_at: string;
    last_used_at: string | null;
    connector_clients: { client_name: string } | null;
    projects: { name: string } | null;
  };

  return ((data ?? []) as unknown as Row[]).map((row) => ({
    id: row.id,
    projectId: row.project_id,
    projectName: row.projects?.name ?? "A project",
    app: row.connector_clients?.client_name ?? "An AI app",
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
  }));
}


export async function revokeGrant(userId: string, grantId: string) {
  const admin = db();

  const { data } = await admin
    .from("connector_grants")
    .update({ revoked_at: new Date().toISOString() } as never)
    .eq("id", grantId)
    .eq("user_id", userId)
    .is("revoked_at", null)
    .select("id, project_id")
    .maybeSingle();

  if (!data) {
    return null;
  }

  await admin.from("connector_tokens").delete().eq("grant_id", grantId);

  return data as { id: string; project_id: string };
}
