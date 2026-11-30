import { authorizationServerMetadata, json, preflight } from "@/lib/connector/http";

export const dynamic = "force-dynamic";


// The sign-in metadata for the issuer
// https://…/api/connector, at the address a client
// derives from that issuer. See lib/connector/http.ts.

export async function GET(request: Request) {
  return json(authorizationServerMetadata(request));
}


export async function OPTIONS() {
  return preflight();
}
