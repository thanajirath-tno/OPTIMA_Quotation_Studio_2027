import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  LOCAL_EMAIL_COOKIE,
  LOCAL_SIGNED_OUT_COOKIE,
} from "../../../chatgpt-auth";
import {
  clearAuthSessionCookies,
  extractCookieValue,
  isValidSameOriginRequest,
  revokeServerSessionByCookie,
  SESSION_COOKIE_NAME,
} from "../../../../lib/auth-session";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  if (!isValidSameOriginRequest(request)) {
    return NextResponse.json(
      { error: "Invalid request origin" },
      { status: 403, headers: NO_STORE },
    );
  }

  let rawCookie = extractCookieValue(request.headers.get("cookie"), SESSION_COOKIE_NAME);
  if (!rawCookie) {
    try {
      const cookieStore = await cookies();
      rawCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    } catch {
      // Ignore outside request context
    }
  }
  if (rawCookie) {
    await revokeServerSessionByCookie(rawCookie).catch(() => {});
  }

  const response = NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE });
  clearAuthSessionCookies(response, request, [
    SESSION_COOKIE_NAME,
    LOCAL_SIGNED_OUT_COOKIE,
    LOCAL_EMAIL_COOKIE,
  ]);
  return response;
}
