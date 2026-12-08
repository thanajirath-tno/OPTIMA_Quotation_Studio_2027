import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  LOCAL_EMAIL_COOKIE,
  LOCAL_SIGNED_OUT_COOKIE,
  safeRelativeReturnPath,
} from "../chatgpt-auth";
import {
  revokeServerSessionByCookie,
  SESSION_COOKIE_NAME,
  sessionCookieOptions,
} from "../../lib/auth-session";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const returnTo = safeRelativeReturnPath(url.searchParams.get("return_to") ?? "/");
  try {
    const cookieStore = await cookies();
    const rawCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (rawCookie) {
      await revokeServerSessionByCookie(rawCookie);
    }
  } catch {
    // Ignore errors while revoking already-missing sessions
  }

  const clearOpts = sessionCookieOptions(request, 0);
  const response = new NextResponse(null, {
    status: 302,
    headers: { Location: returnTo, "Cache-Control": "no-store" },
  });
  response.cookies.set(SESSION_COOKIE_NAME, "", clearOpts);
  response.cookies.set(LOCAL_SIGNED_OUT_COOKIE, "", clearOpts);
  response.cookies.set(LOCAL_EMAIL_COOKIE, "", clearOpts);
  if (clearOpts.secure) {
    response.headers.append(
      "Set-Cookie",
      `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`,
    );
  }
  return response;
}
