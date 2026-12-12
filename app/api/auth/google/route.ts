import { NextResponse } from "next/server";
import { getDb, storageHandler } from "../../../../db";
import { auditLogs } from "../../../../db/schema";
import {
  isAllowedCorporateEmail,
  isPasswordAuthConfigured,
  verifyFirebaseIdToken,
} from "../../../../lib/auth-provider";
import {
  createServerSession,
  isEmailRevokedByAdmin,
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

async function handlePOST(request: Request) {
  if (!isValidSameOriginRequest(request)) {
    return NextResponse.json(
      { code: "ORIGIN_MISMATCH", error: "Invalid request origin" },
      { status: 403, headers: NO_STORE },
    );
  }

  if (!isPasswordAuthConfigured()) {
    return NextResponse.json(
      {
        code: "AUTH_NOT_CONFIGURED",
        error: "Authentication service is not configured yet.",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  const ip = clientIpFromRequest(request);
  const ipLimit = consumeRateLimit(`google-login:ip:${ip}`, 20, 15 * 60 * 1000);
  if (!ipLimit.allowed) {
    const retryAfter = Math.max(ipLimit.retryAfterSeconds, 60);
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

  let input: Record<string, unknown>;
  try {
    input = await readJsonObject(request, 16_384);
  } catch (error) {
    return (
      requestInputResponse(error) ??
      NextResponse.json(
        { error: "Invalid sign-in request" },
        { status: 400, headers: NO_STORE },
      )
    );
  }

  const idToken = typeof input.idToken === "string" ? input.idToken.trim() : "";
  const refreshToken =
    typeof input.refreshToken === "string" &&
    input.refreshToken.trim().length > 0 &&
    input.refreshToken.trim().length <= 4096
      ? input.refreshToken.trim()
      : undefined;

  if (!idToken || idToken.length > 16_384) {
    return NextResponse.json(
      { code: "INVALID_TOKEN", error: "Invalid Google sign-in token." },
      { status: 401, headers: NO_STORE },
    );
  }

  const verified = await verifyFirebaseIdToken(idToken);
  if (!verified || !verified.emailVerified) {
    return NextResponse.json(
      { code: "INVALID_TOKEN", error: "Google sign-in could not be verified." },
      { status: 401, headers: NO_STORE },
    );
  }

  if (!isAllowedCorporateEmail(verified.email)) {
    return NextResponse.json(
      {
        code: "CORPORATE_DOMAIN_REQUIRED",
        error: "Please sign in with your @optima-training.com Google account.",
      },
      { status: 403, headers: NO_STORE },
    );
  }

  if (await isEmailRevokedByAdmin(verified.email, verified.authTime * 1000)) {
    return NextResponse.json(
      { code: "ACCOUNT_REVOKED", error: "Account access has been revoked." },
      { status: 403, headers: NO_STORE },
    );
  }

  bindFirestoreToken(idToken);

  const linked = await resolveAndLinkUserIdentity({
    email: verified.email,
    authUid: verified.uid,
    displayName: verified.displayName,
    idToken,
  });

  if (!linked.ok) {
    const status =
      linked.reason === "NOT_ENROLLED" || linked.reason === "DISABLED" ? 403 : 401;
    return NextResponse.json(
      {
        code: linked.reason,
        error:
          linked.reason === "NOT_ENROLLED" || linked.reason === "DISABLED"
            ? "This company email is not authorized yet. Contact your administrator."
            : "Account could not be linked. Contact your administrator.",
      },
      { status, headers: NO_STORE },
    );
  }

  resetRateLimit(`login:acct:${ip}:${linked.email}`);

  const { cookieValue } = await createServerSession({
    userId: linked.userId,
    authUid: verified.uid,
    email: linked.email,
    displayName: linked.displayName,
    firebaseIdToken: idToken,
    firebaseRefreshToken: refreshToken,
    firebaseIdTokenExpiresAt: Date.now() + 3500 * 1000,
  });

  await getDb().insert(auditLogs).values({
    id: crypto.randomUUID(),
    action: "USER_SIGNED_IN",
    actorId: linked.userId,
    actorEmail: linked.email,
    details: `Signed in via Google (${linked.role})`,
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
