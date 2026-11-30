import { json, preflight, publicOrigin } from "@/lib/connector/http";

export const dynamic = "force-dynamic";


// ==========================================
// HOW TO SIGN AN AI APP IN
// ==========================================
//
// RFC 8414 metadata for the connector's OAuth server:
// public clients only, PKCE with S256, and dynamic
// registration so Claude can register itself.
//

export async function GET(request: Request) {
  const origin = publicOrigin(request);

  return json({
    issuer: origin,
    authorization_endpoint: `${origin}/connect`,
    token_endpoint: `${origin}/api/connector/token`,
    registration_endpoint: `${origin}/api/connector/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["project"],
  });
}


export async function OPTIONS() {
  return preflight();
}
