import { authorizationServerMetadata, json, preflight } from "@/lib/connector/http";

export const dynamic = "force-dynamic";


// ==========================================
// HOW TO SIGN AN AI APP IN
// ==========================================
//
// RFC 8414 metadata at the standard address: public
// clients only, PKCE with S256, dynamic registration.
// Also served under /api/connector/.well-known/ for
// servers whose front end keeps /.well-known.
//

export async function GET(request: Request) {
  return json(authorizationServerMetadata(request));
}


export async function OPTIONS() {
  return preflight();
}
