import { json, mcpUrl, preflight, publicOrigin } from "@/lib/connector/http";

export const dynamic = "force-dynamic";


// ==========================================
// WHERE TO SIGN IN FOR THE CONNECTOR
// ==========================================
//
// RFC 9728. An AI app that gets a 401 from the MCP
// endpoint reads this to learn who issues tokens for
// it. Answered at the bare address and with the
// resource's path appended, since clients try both.
//

export async function GET(request: Request) {
  return json({
    resource: mcpUrl(request),
    authorization_servers: [publicOrigin(request)],
    bearer_methods_supported: ["header"],
    resource_name: "Teamski",
  });
}


export async function OPTIONS() {
  return preflight();
}
