import { NextResponse } from "next/server";
import {
  LOCAL_EMAIL_COOKIE,
  LOCAL_SIGNED_OUT_COOKIE,
  safeRelativeReturnPath,
} from "../chatgpt-auth";
import { sessionCookieOptions } from "../../lib/auth-session";

export const dynamic = "force-dynamic";

// Preserved legacy path: redirects cleanly to the login screen without creating any local bypass session.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const returnTo = safeRelativeReturnPath(url.searchParams.get("return_to") ?? "/");
  const clearOpts = sessionCookieOptions(request, 0);
  const response = new NextResponse(null, {
    status: 302,
    headers: { Location: returnTo, "Cache-Control": "no-store" },
  });
  response.cookies.set(LOCAL_SIGNED_OUT_COOKIE, "", clearOpts);
  response.cookies.set(LOCAL_EMAIL_COOKIE, "", clearOpts);
  return response;
}
