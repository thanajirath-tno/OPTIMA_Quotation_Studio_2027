import { NextResponse } from "next/server";
import { getDb, storageHandler } from "../../../../db";
import { auditLogs } from "../../../../db/schema";
import {
  getAuthProvider,
  isAllowedCorporateEmail,
  isPasswordAuthConfigured,
  normalizeEmailAddress,
} from "../../../../lib/auth-provider";
import {
  createServerSession,
  isValidSameOriginRequest,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  sessionCookieOptions,
} from "../../../../lib/auth-session";
import { bindFirestoreToken } from "../../../../lib/firestore-context";
import { resolveAndLinkUserIdentity } from "../../../../lib/identity-link";
import {
  clientIpFromRequest,
  consumeRateLimit,
  resetRateLimit,
} from "../../../../lib/rate-limit";
import { readJsonObject, requestInputResponse } from "../../../../lib/request-input";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const GENERIC_AUTH_ERROR = "Invalid email or password, or account is not authorized.";

async function handlePOST(request: Request) {
  if (!isValidSameOriginRequest(request)) {
    console.warn("OPTIMA_LOGIN_ORIGIN_MISMATCH", {
      origin: request.headers.get("origin") ?? "",
      host: request.headers.get("host") ?? "",
      forwardedHost: request.headers.get("x-forwarded-host") ?? "",
      secFetchSite: request.headers.get("sec-fetch-site") ?? "",
    });
    return NextResponse.json(
      { code: "ORIGIN_MISMATCH", error: "Invalid request origin" },
      { status: 403, headers: NO_STORE },
    );
  }

  if (!isPasswordAuthConfigured()) {
    return NextResponse.json(
      {
        code: "AUTH_NOT_CONFIGURED",
        error: "Email and password authentication is not configured yet.",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  let input: Record<string, unknown>;
  try {
    input = await readJsonObject(request, 8192);
  } catch (error) {
    return (
      requestInputResponse(error) ??
      NextResponse.json(
        { error: "Invalid sign-in request" },
        { status: 400, headers: NO_STORE },
      )
    );
  }

  const rawEmail = typeof input.email === "string" ? input.email : "";
  const password = typeof input.password === "string" ? input.password : "";
  const email = normalizeEmailAddress(rawEmail);

  if (!email || !password || password.length > 256) {
    return NextResponse.json(
      { error: GENERIC_AUTH_ERROR },
      { status: 401, headers: NO_STORE },
    );
  }

  const ip = clientIpFromRequest(request);
  const ipLimit = consumeRateLimit(`login:ip:${ip}`, 20, 15 * 60 * 1000);
  const acctLimitKey = `login:acct:${ip}:${email}`;
  const acctLimit = consumeRateLimit(acctLimitKey, 5, 15 * 60 * 1000);
  if (!ipLimit.allowed || !acctLimit.allowed) {
    const retryAfter = Math.max(ipLimit.retryAfterSeconds, acctLimit.retryAfterSeconds, 60);
    return NextResponse.json(
      {
        code: "RATE_LIMITED",
        error: "Too many sign-in attempts. Please wait and try again.",
        retryAfterSeconds: retryAfter,
      },
      {
        status: 429,
        headers: { ...NO_STORE, "Retry-After": String(retryAfter) },
      },
    );
  }

  // Enforce company email domain without disclosing account existence.
  if (!isAllowedCorporateEmail(email)) {
    return NextResponse.json(
      { error: GENERIC_AUTH_ERROR },
      { status: 401, headers: NO_STORE },
    );
  }

  const providerResult = await getAuthProvider().signInWithPassword(email, password);
  if (!providerResult.ok) {
    if (providerResult.code === "NOT_CONFIGURED") {
      return NextResponse.json(
        {
          code: "AUTH_NOT_CONFIGURED",
          error: "Email and password authentication is not configured yet.",
        },
        { status: 503, headers: NO_STORE },
      );
    }
    if (providerResult.code === "RATE_LIMITED") {
      return NextResponse.json(
        {
          code: "RATE_LIMITED",
          error: "Too many sign-in attempts. Please wait and try again.",
          retryAfterSeconds: 60,
        },
        {
          status: 429,
          headers: { ...NO_STORE, "Retry-After": "60" },
        },
      );
    }
    if (providerResult.code === "EMAIL_PASSWORD_DISABLED") {
      return NextResponse.json(
        {
          code: "EMAIL_PASSWORD_DISABLED",
          error:
            "Email/Password sign-in is not enabled in Firebase Authentication. Sign in with Google instead.",
        },
        { status: 503, headers: NO_STORE },
      );
    }
    if (providerResult.code === "PROVIDER_UNAVAILABLE") {
      return NextResponse.json(
        {
          code: "PROVIDER_UNAVAILABLE",
          error: "Authentication service is temporarily unavailable. Please try again.",
        },
        { status: 503, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { error: GENERIC_AUTH_ERROR },
      { status: 401, headers: NO_STORE },
    );
  }

  // Bind the freshly authenticated Firebase ID token so all Cloud Firestore reads & commits
  // inside resolveAndLinkUserIdentity and auditLogs succeed under Firestore security rules.
  bindFirestoreToken(providerResult.idToken);

  const linked = await resolveAndLinkUserIdentity({
    email: providerResult.email,
    authUid: providerResult.uid,
    displayName: providerResult.displayName,
    idToken: providerResult.idToken,
  });

  if (!linked.ok) {
    console.warn("OPTIMA_LOGIN_IDENTITY_REJECTED", {
      reason: linked.reason,
    });
    return NextResponse.json(
      { error: GENERIC_AUTH_ERROR },
      { status: 401, headers: NO_STORE },
    );
  }

  resetRateLimit(acctLimitKey);

  const { cookieValue } = await createServerSession({
    userId: linked.userId,
    authUid: providerResult.uid,
    email: linked.email,
    displayName: linked.displayName,
    firebaseIdToken: providerResult.idToken,
    firebaseRefreshToken: providerResult.refreshToken,
    firebaseIdTokenExpiresAt: providerResult.expiresInSec
      ? Date.now() + providerResult.expiresInSec * 1000
      : undefined,
  });

  await getDb().insert(auditLogs).values({
    id: crypto.randomUUID(),
    action: "USER_SIGNED_IN",
    actorId: linked.userId,
    actorEmail: linked.email,
    details: `Signed in via email/password (${linked.role})`,
    createdAt: new Date().toISOString(),
  });

  const response = NextResponse.json(
    {
      ok: true,
      user: {
        email: linked.email,
        role: linked.role,
        displayName: linked.displayName,
      },
    },
    { status: 200, headers: NO_STORE },
  );
  response.cookies.set(
    SESSION_COOKIE_NAME,
    cookieValue,
    sessionCookieOptions(request, SESSION_TTL_SECONDS),
  );
  return response;
}

export const POST = storageHandler(handlePOST);
