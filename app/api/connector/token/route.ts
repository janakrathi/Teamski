import { exchangeCode, refreshTokens } from "@/lib/connector/oauth";

import { json, preflight } from "@/lib/connector/http";

export const dynamic = "force-dynamic";


// ==========================================
// CODES AND REFRESH TOKENS IN, TOKENS OUT
// ==========================================

export async function POST(request: Request) {
  const type = request.headers.get("content-type") ?? "";

  // The spec says form-encoded; accept JSON too, since
  // some clients send it.

  let form: URLSearchParams;

  if (type.includes("application/json")) {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

    form = new URLSearchParams(
      Object.entries(body)
        .filter(([, value]) => typeof value === "string")
        .map(([key, value]) => [key, value as string])
    );
  } else {
    form = new URLSearchParams(await request.text());
  }

  const grantType = form.get("grant_type");

  try {
    const result =
      grantType === "authorization_code"
        ? await exchangeCode(form)
        : grantType === "refresh_token"
          ? await refreshTokens(form)
          : ({
              error: "unsupported_grant_type",
              error_description: "Use authorization_code or refresh_token.",
            } as const);

    return json(result, "error" in result ? 400 : 200);
  } catch (cause) {
    console.error("[connector] token:", cause);

    return json({ error: "server_error", error_description: "Could not issue a token." }, 500);
  }
}


export async function OPTIONS() {
  return preflight();
}
