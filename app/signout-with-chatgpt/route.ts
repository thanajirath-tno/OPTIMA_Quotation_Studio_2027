import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  LOCAL_EMAIL_COOKIE,
  LOCAL_SIGNED_OUT_COOKIE,
  safeRelativeReturnPath,
} from "../chatgpt-auth";
import {
  clearAuthSessionCookies,
  extractCookieValue,
  revokeServerSessionByCookie,
  SESSION_COOKIE_NAME,
} from "../../lib/auth-session";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const returnTo = safeRelativeReturnPath(url.searchParams.get("return_to") ?? "/");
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

  const response = new NextResponse(null, {
    status: 302,
    headers: { Location: returnTo, "Cache-Control": "no-store" },
  });
  clearAuthSessionCookies(response, request, [
    SESSION_COOKIE_NAME,
    LOCAL_SIGNED_OUT_COOKIE,
    LOCAL_EMAIL_COOKIE,
  ]);
  return response;
}
