import { publicOrigin } from "@/lib/connector/http";

export const dynamic = "force-dynamic";


// The default authorisation address older MCP clients
// use when they find no metadata: on to the consent
// page, with the request as it came.

export async function GET(request: Request) {
  const { search } = new URL(request.url);

  return Response.redirect(`${publicOrigin(request)}/connect${search}`, 302);
}
