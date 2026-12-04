import { NextResponse } from "next/server";
import {
  LOCAL_EMAIL_COOKIE,
  LOCAL_SIGNED_OUT_COOKIE,
  safeRelativeReturnPath,
} from "../chatgpt-auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const returnTo = safeRelativeReturnPath(url.searchParams.get("return_to") ?? "/");
  const isHttps =
    request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() === "https" ||
    url.protocol === "https:";
  const cookieBase = {
    httpOnly: true,
    sameSite: isHttps ? ("none" as const) : ("lax" as const),
    secure: isHttps,
    path: "/",
  };
  const response = new NextResponse(null, {
    status: 302,
    headers: { Location: returnTo, "Cache-Control": "no-store" },
  });
  response.cookies.set(LOCAL_SIGNED_OUT_COOKIE, "1", cookieBase);
  response.cookies.set(LOCAL_EMAIL_COOKIE, "", {
    ...cookieBase,
    maxAge: 0,
  });
  return response;
}
