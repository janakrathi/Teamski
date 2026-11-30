import "server-only";


// ==========================================
// ADDRESSES AND HEADERS FOR THE CONNECTOR
// ==========================================


// The address the outside world uses for this server.
// Behind a tunnel or proxy that is not the one Next
// sees, so the configured site URL wins.

export function publicOrigin(request: Request) {
  const configured = process.env.NEXT_PUBLIC_SITE_URL;

  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Fall through to the headers.
    }
  }

  const url = new URL(request.url);

  const host =
    request.headers.get("x-forwarded-host") ??
    request.headers.get("host");

  if (!host) {
    return url.origin;
  }

  const proto =
    request.headers.get("x-forwarded-proto") ??
    url.protocol.replace(":", "");

  return `${proto}://${host}`;
}


export const MCP_PATH = "/api/connector/mcp";


export function mcpUrl(request: Request) {
  return `${publicOrigin(request)}${MCP_PATH}`;
}


// ------------------------------------------
// DISCOVERY THAT SURVIVES THE FRONT SERVER
// ------------------------------------------
//
// On teamski.in, Apache answers /.well-known/ itself
// (it keeps certificate checks there), so those
// addresses never reach the app. Everything an AI app
// needs is therefore also served under /api/connector:
//
//   - the 401 points at /api/connector/oauth-protected-resource
//   - that names the issuer https://…/api/connector
//   - for an issuer with a path, clients look for
//     https://…/api/connector/.well-known/openid-configuration
//     once the /.well-known/… forms come back 404.
//
// The root /.well-known routes stay, for servers that
// do pass them through.
//

export const ISSUER_PATH = "/api/connector";


export function issuerUrl(request: Request) {
  return `${publicOrigin(request)}${ISSUER_PATH}`;
}


export function resourceMetadataUrl(request: Request) {
  return `${publicOrigin(request)}${ISSUER_PATH}/oauth-protected-resource`;
}


export function protectedResourceMetadata(request: Request) {
  return {
    resource: mcpUrl(request),
    authorization_servers: [issuerUrl(request)],
    bearer_methods_supported: ["header"],
    resource_name: "Teamski",
  };
}


// RFC 8414 metadata, with the few OpenID fields that
// clients reading it as an OpenID configuration
// require. Teamski issues no ID tokens; those fields
// only satisfy the parser.

export function authorizationServerMetadata(request: Request) {
  const origin = publicOrigin(request);

  return {
    issuer: issuerUrl(request),
    authorization_endpoint: `${origin}/connect`,
    token_endpoint: `${origin}${ISSUER_PATH}/token`,
    registration_endpoint: `${origin}${ISSUER_PATH}/register`,
    jwks_uri: `${origin}${ISSUER_PATH}/jwks`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["project"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["RS256"],
  };
}


// These endpoints are called with bearer tokens or
// nothing at all - never cookies - so any origin may
// call them (the MCP inspector, for one, runs in a
// browser).

export const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
  "Access-Control-Max-Age": "86400",
};


export function preflight() {
  return new Response(null, { status: 204, headers: CORS });
}


export function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return Response.json(body, {
    status,
    headers: { ...CORS, "Cache-Control": "no-store", ...extra },
  });
}
