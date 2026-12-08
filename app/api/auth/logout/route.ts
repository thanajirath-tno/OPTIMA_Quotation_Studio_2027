import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  LOCAL_EMAIL_COOKIE,
  LOCAL_SIGNED_OUT_COOKIE,
} from "../../../chatgpt-auth";
import {
  isValidSameOriginRequest,
  revokeServerSessionByCookie,
  SESSION_COOKIE_NAME,
  sessionCookieOptions,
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

  try {
    const cookieStore = await cookies();
    const rawCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (rawCookie) {
      await revokeServerSessionByCookie(rawCookie);
    }
  } catch {
    // Ignore outside request context
  }

  const clearOpts = sessionCookieOptions(request, 0);
  const response = NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE });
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
