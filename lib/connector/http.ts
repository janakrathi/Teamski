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


export function resourceMetadataUrl(request: Request) {
  return `${publicOrigin(request)}/.well-known/oauth-protected-resource${MCP_PATH}`;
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
