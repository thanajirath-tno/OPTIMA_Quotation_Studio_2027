import { NextResponse } from "next/server";
import {
  LOCAL_EMAIL_COOKIE,
  LOCAL_SIGNED_OUT_COOKIE,
  safeRelativeReturnPath,
} from "../chatgpt-auth";

export const dynamic = "force-dynamic";

function validLocalEmail(value: string | null): string | null {
  const email = (value ?? "").trim().toLowerCase();
  if (!email || email.length > 254) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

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
  response.cookies.set(LOCAL_SIGNED_OUT_COOKIE, "", {
    ...cookieBase,
    maxAge: 0,
  });
  if (!process.env.OPTIMA_IAP_AUDIENCE) {
    const requestedEmail = validLocalEmail(url.searchParams.get("email"));
    if (requestedEmail) {
      response.cookies.set(LOCAL_EMAIL_COOKIE, requestedEmail, cookieBase);
    } else {
      response.cookies.set(LOCAL_EMAIL_COOKIE, "", {
        ...cookieBase,
        maxAge: 0,
      });
    }
  }
  return response;
}
