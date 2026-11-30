import { json, preflight, protectedResourceMetadata } from "@/lib/connector/http";

export const dynamic = "force-dynamic";


// RFC 9728 metadata where the front server cannot get
// in the way. The connector's 401 points here.

export async function GET(request: Request) {
  return json(protectedResourceMetadata(request));
}


export async function OPTIONS() {
  return preflight();
}
