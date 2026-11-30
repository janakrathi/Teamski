import { registerClient } from "@/lib/connector/oauth";

import { json, preflight } from "@/lib/connector/http";

export const dynamic = "force-dynamic";


// ==========================================
// AN AI APP REGISTERS ITSELF
// ==========================================
//
// RFC 7591 dynamic client registration. Claude calls
// this the first time someone adds the connector. A
// registration grants nothing on its own: access still
// needs a signed-in person to allow it on /connect.
//

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);

  const result = await registerClient(body);

  if ("error" in result) {
    return json(result, result.error === "server_error" ? 500 : 400);
  }

  return json(
    {
      client_id: result.client.client_id,
      client_name: result.client.client_name,
      redirect_uris: result.client.redirect_uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      client_id_issued_at: Math.floor(Date.now() / 1000),
    },
    201
  );
}


export async function OPTIONS() {
  return preflight();
}
