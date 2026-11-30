import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import { bearerFrom } from "@/lib/connector/shared";

import { callerFromToken } from "@/lib/connector/oauth";

import { connectorServer } from "@/lib/connector/tools";

import {
  CORS,
  json,
  preflight,
  resourceMetadataUrl,
} from "@/lib/connector/http";

export const dynamic = "force-dynamic";


// ==========================================
// THE CONNECTOR ITSELF
// ==========================================
//
// The address people paste into Claude (Settings →
// Connectors → Add custom connector). Streamable HTTP,
// stateless: every request carries its bearer token,
// and the server for it is built fresh, bound to the
// one project that token was granted for.
//

function unauthorised(request: Request, description: string) {
  return json(
    { error: "invalid_token", error_description: description },
    401,
    {
      "WWW-Authenticate": `Bearer resource_metadata="${resourceMetadataUrl(request)}", error="invalid_token"`,
    }
  );
}


async function handle(request: Request) {
  const token = bearerFrom(request.headers.get("authorization"));

  if (!token) {
    return unauthorised(request, "Connect Teamski to sign in.");
  }

  const caller = await callerFromToken(token);

  if (!caller) {
    return unauthorised(
      request,
      "This connection has expired, was removed, or you are no longer in the project."
    );
  }

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  const server = connectorServer(caller);

  await server.connect(transport);

  const response = await transport.handleRequest(request);

  const headers = new Headers(response.headers);

  for (const [key, value] of Object.entries(CORS)) {
    headers.set(key, value);
  }

  headers.set("Cache-Control", "no-store");

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}


export async function POST(request: Request) {
  return handle(request);
}


export async function GET(request: Request) {
  return handle(request);
}


export async function DELETE(request: Request) {
  return handle(request);
}


export async function OPTIONS() {
  return preflight();
}
