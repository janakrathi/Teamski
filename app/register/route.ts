// The default registration address older MCP clients
// use when they find no metadata. Same handler as
// /api/connector/register.

export { POST, OPTIONS } from "@/app/api/connector/register/route";

export const dynamic = "force-dynamic";
