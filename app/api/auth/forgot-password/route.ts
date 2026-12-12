import { NextResponse } from "next/server";
import { getDb, storageHandler } from "../../../../db";
import { appUsers } from "../../../../db/schema";
import { eq } from "../../../../db/query";
import {
  getAuthProvider,
  isAllowedCorporateEmail,
  isPasswordAuthConfigured,
  isValidEmailFormat,
  normalizeEmailAddress,
} from "../../../../lib/auth-provider";
import {
  isValidSameOriginRequest,
  resolvePublicAppOrigin,
} from "../../../../lib/auth-session";
import { bootstrapAdminEmail } from "../../../../lib/authorization";
import {
  getActiveFirestoreToken,
  isFirestoreRecordStoreEnabled,
} from "../../../../lib/firestore-context";
import { isFirestoreUsersConfigured } from "../../../../lib/firestore-users";
import { clientIpFromRequest, consumeRateLimit } from "../../../../lib/rate-limit";
import { readJsonObject, requestInputResponse } from "../../../../lib/request-input";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const GENERIC_RESET_RESPONSE = {
  ok: true,
  message:
    "If this company email is active in OPTIMA, a one-time password reset link has been sent.",
};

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
        error: "Password reset service is not configured yet.",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  let input: Record<string, unknown>;
  try {
    input = await readJsonObject(request, 4096);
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
  const ip = clientIpFromRequest(request);
  const ipLimit = consumeRateLimit(`reset:ip:${ip}`, 10, 15 * 60 * 1000);
  const acctLimit = consumeRateLimit(
    `reset:acct:${ip}:${email || "empty"}`,
    3,
    15 * 60 * 1000,
  );
  if (!ipLimit.allowed || !acctLimit.allowed) {
    const retryAfter = Math.max(ipLimit.retryAfterSeconds, acctLimit.retryAfterSeconds, 60);
    return NextResponse.json(
      {
        code: "RATE_LIMITED",
        error: "Too many reset requests. Please wait and try again.",
        retryAfterSeconds: retryAfter,
      },
      {
        status: 429,
        headers: { ...NO_STORE, "Retry-After": String(retryAfter) },
      },
    );
  }

  if (!isValidEmailFormat(email) || !isAllowedCorporateEmail(email)) {
    return NextResponse.json(GENERIC_RESET_RESPONSE, { status: 200, headers: NO_STORE });
  }

  const bootstrapAdmin = bootstrapAdminEmail();
  const isBootstrap = Boolean(bootstrapAdmin && email === bootstrapAdmin);

  // When Cloud Firestore is the active record store, unauthenticated requests have no
  // Firebase bearer token and must not query protected Firestore collections. Dispatch the
  // non-enumerating corporate reset directly via Firebase Auth instead.
  if (isFirestoreRecordStoreEnabled() && !getActiveFirestoreToken()) {
    await getAuthProvider().sendPasswordResetLink(email, buildResetContinueUrl(request));
    return NextResponse.json(GENERIC_RESET_RESPONSE, { status: 200, headers: NO_STORE });
  }

  const [entry] = await getDb()
    .select()
    .from(appUsers)
    .where(eq(appUsers.email, email))
    .limit(1);

  if (isBootstrap || entry?.active || (!entry && isFirestoreUsersConfigured())) {
    await getAuthProvider().sendPasswordResetLink(email, buildResetContinueUrl(request));
  }

  // Always return identical non-enumerating success message.
  return NextResponse.json(GENERIC_RESET_RESPONSE, { status: 200, headers: NO_STORE });
}

export const POST = storageHandler(handlePOST);
