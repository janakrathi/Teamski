import { json, preflight, protectedResourceMetadata } from "@/lib/connector/http";

export const dynamic = "force-dynamic";


// ==========================================
// WHERE TO SIGN IN FOR THE CONNECTOR
// ==========================================
//
// RFC 9728, at the standard address. Answered bare and
// with the resource's path appended, since clients try
// both. Behind a front server that keeps /.well-known
// for itself this never runs; the same document is at
// /api/connector/oauth-protected-resource.
//

export async function GET(request: Request) {
  return json(protectedResourceMetadata(request));
}


export async function OPTIONS() {
  return preflight();
}
