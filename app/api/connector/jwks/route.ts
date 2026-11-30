import { json, preflight } from "@/lib/connector/http";

export const dynamic = "force-dynamic";


// Required by clients that read the sign-in metadata as
// an OpenID configuration. Teamski signs no ID tokens,
// so there are no keys to publish.

export async function GET() {
  return json({ keys: [] });
}


export async function OPTIONS() {
  return preflight();
}
