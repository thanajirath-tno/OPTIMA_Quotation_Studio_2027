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
  resolvePublicAppOrigin,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  sessionCookieOptions,
} from "../../../../lib/auth-session";
import { bootstrapAdminEmail } from "../../../../lib/authorization";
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

function isStrongPassword(password: string): boolean {
  if (password.length < 10 || password.length > 128) return false;
  return /[A-Za-z]/.test(password) && /\d/.test(password);
}

function buildResetContinueUrl(request: Request): string | undefined {
  const origin = resolvePublicAppOrigin(request);
  return origin ? `${origin}/?passwordReset=1` : undefined;
}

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

  let input: Record<string, unknown>;
  try {
    input = await readJsonObject(request, 8192);
  } catch (error) {
    return (
      requestInputResponse(error) ??
      NextResponse.json(
        { error: "Invalid request" },
        { status: 400, headers: NO_STORE },
      )
    );
  }

  const email = normalizeEmailAddress(typeof input.email === "string" ? input.email : "");
  const newPassword = typeof input.newPassword === "string" ? input.newPassword : "";

  const ip = clientIpFromRequest(request);
  const ipLimit = consumeRateLimit(`super-admin-setup:ip:${ip}`, 5, 15 * 60 * 1000);
  const acctLimit = consumeRateLimit(
    `super-admin-setup:acct:${ip}:${email || "empty"}`,
    3,
    15 * 60 * 1000,
  );
  if (!ipLimit.allowed || !acctLimit.allowed) {
    const retryAfter = Math.max(ipLimit.retryAfterSeconds, acctLimit.retryAfterSeconds, 60);
    return NextResponse.json(
      {
        code: "RATE_LIMITED",
        error: "Too many setup attempts. Please wait and try again.",
        retryAfterSeconds: retryAfter,
      },
      {
        status: 429,
        headers: { ...NO_STORE, "Retry-After": String(retryAfter) },
      },
    );
  }

  const bootstrapAdmin = bootstrapAdminEmail();
  if (
    !email ||
    !bootstrapAdmin ||
    email !== bootstrapAdmin ||
    !isAllowedCorporateEmail(email)
  ) {
    return NextResponse.json(
      {
        code: "NOT_SUPER_ADMIN",
        error: "First-time password setup is restricted to the configured Super Admin email.",
      },
      { status: 403, headers: NO_STORE },
    );
  }

  if (!isStrongPassword(newPassword)) {
    return NextResponse.json(
      {
        code: "WEAK_PASSWORD",
        error: "Password must be at least 10 characters and include both letters and numbers.",
      },
      { status: 400, headers: NO_STORE },
    );
  }

  const provider = getAuthProvider();
  if (!provider.provisionOrSetUserPassword) {
    return NextResponse.json(
      {
        code: "PROVIDER_UNAVAILABLE",
        error: "Authentication setup provider is unavailable.",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  // Strictly atomic first-time creation: if the Super Admin account already exists in Firebase Auth,
  // never overwrite its password — send a one-time password reset link instead.
  const setupResult = await provider.provisionOrSetUserPassword(
    email,
    newPassword,
    buildResetContinueUrl(request),
    { createOnly: true },
  );

  if (!setupResult.ok) {
    if (setupResult.code === "WEAK_PASSWORD") {
      return NextResponse.json(
        {
          code: "WEAK_PASSWORD",
          error: "Password does not meet security requirements.",
        },
        { status: 400, headers: NO_STORE },
      );
    }
    if (setupResult.code === "ACCOUNT_ALREADY_EXISTS_RESET_SENT") {
      return NextResponse.json(
        {
          code: "ACCOUNT_ALREADY_EXISTS_RESET_SENT",
          error:
            "This Super Admin account already exists. A one-time password reset link has been sent to your email, or you can sign in with Google right away.",
        },
        { status: 409, headers: NO_STORE },
      );
    }
    if (setupResult.code === "EMAIL_PASSWORD_DISABLED") {
      return NextResponse.json(
        {
          code: "EMAIL_PASSWORD_DISABLED",
          error:
            "Email/Password sign-in is not enabled in Firebase Authentication yet. Sign in with Google instead.",
        },
        { status: 503, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      {
        code: setupResult.code,
        error: "Authentication service is temporarily unavailable. Please try again.",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  let uid = setupResult.uid;
  let idToken = setupResult.idToken;
  let refreshToken = setupResult.refreshToken;
  let expiresInSec = setupResult.expiresInSec;
  let displayName = email;

  if (!idToken || !uid) {
    const signInResult = await provider.signInWithPassword(email, newPassword);
    if (!signInResult.ok) {
      return NextResponse.json(
        {
          ok: true,
          requiresSignIn: true,
          message: "Super Admin password created. Please sign in now.",
        },
        { status: 200, headers: NO_STORE },
      );
    }
    uid = signInResult.uid;
    idToken = signInResult.idToken;
    refreshToken = signInResult.refreshToken;
    expiresInSec = signInResult.expiresInSec;
    displayName = signInResult.displayName || email;
  }

  bindFirestoreToken(idToken);

  const linked = await resolveAndLinkUserIdentity({
    email,
    authUid: uid,
    displayName,
    idToken,
  });

  if (!linked.ok) {
    return NextResponse.json(
      {
        code: linked.reason,
        error: "Could not link Super Admin identity.",
      },
      { status: 403, headers: NO_STORE },
    );
  }

  resetRateLimit(`login:acct:${ip}:${email}`);

  const { cookieValue } = await createServerSession({
    userId: linked.userId,
    authUid: uid,
    email: linked.email,
    displayName: linked.displayName,
    firebaseIdToken: idToken,
    firebaseRefreshToken: refreshToken,
    firebaseIdTokenExpiresAt: expiresInSec
      ? Date.now() + expiresInSec * 1000
      : undefined,
  });

  await getDb().insert(auditLogs).values({
    id: crypto.randomUUID(),
    action: "SUPER_ADMIN_FIRST_TIME_SETUP",
    actorId: linked.userId,
    actorEmail: linked.email,
    details: "Completed Super Admin first-time password setup",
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
