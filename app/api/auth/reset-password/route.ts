import { NextResponse } from "next/server";
import { getDb, storageHandler } from "../../../../db";
import { appUsers, auditLogs } from "../../../../db/schema";
import { eq } from "../../../../db/query";
import {
  getAuthProvider,
  isAllowedCorporateEmail,
  isPasswordAuthConfigured,
} from "../../../../lib/auth-provider";
import {
  isValidSameOriginRequest,
  revokeAllSessionsForEmail,
} from "../../../../lib/auth-session";
import { bootstrapAdminEmail } from "../../../../lib/authorization";
import { clientIpFromRequest, consumeRateLimit } from "../../../../lib/rate-limit";
import { readJsonObject, requestInputResponse } from "../../../../lib/request-input";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function isStrongPassword(password: string): boolean {
  if (password.length < 10 || password.length > 128) return false;
  return /[A-Za-z]/.test(password) && /\d/.test(password);
}

async function isActiveCorporateAccount(email: string): Promise<boolean> {
  if (!isAllowedCorporateEmail(email)) return false;
  const bootstrap = bootstrapAdminEmail();
  if (bootstrap && email === bootstrap) return true;
  const [entry] = await getDb()
    .select()
    .from(appUsers)
    .where(eq(appUsers.email, email))
    .limit(1);
  return Boolean(entry?.active);
}

async function handlePOST(request: Request) {
  if (!isValidSameOriginRequest(request)) {
    return NextResponse.json(
      { error: "Invalid request origin" },
      { status: 403, headers: NO_STORE },
    );
  }

  if (!isPasswordAuthConfigured()) {
    return NextResponse.json(
      {
        code: "AUTH_NOT_CONFIGURED",
        error: "Password setup and reset service is not configured yet.",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  const ip = clientIpFromRequest(request);
  const limit = consumeRateLimit(`reset-confirm:ip:${ip}`, 15, 15 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      {
        code: "RATE_LIMITED",
        error: "Too many attempts. Please wait and try again.",
        retryAfterSeconds: limit.retryAfterSeconds,
      },
      {
        status: 429,
        headers: { ...NO_STORE, "Retry-After": String(limit.retryAfterSeconds) },
      },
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

  const action = typeof input.action === "string" ? input.action : "";
  const oobCode = typeof input.oobCode === "string" ? input.oobCode.trim() : "";
  if (!oobCode || oobCode.length > 512) {
    return NextResponse.json(
      { code: "EXPIRED_OR_INVALID", error: "This one-time link is invalid or has expired." },
      { status: 400, headers: NO_STORE },
    );
  }

  if (action === "verify") {
    const verified = await getAuthProvider().verifyPasswordResetCode(oobCode);
    if (!verified.ok) {
      const status = verified.code === "EXPIRED_OR_INVALID" ? 400 : 503;
      return NextResponse.json(
        {
          code: verified.code,
          error:
            verified.code === "EXPIRED_OR_INVALID"
              ? "This one-time link is invalid or has expired."
              : "Authentication service is temporarily unavailable.",
        },
        { status, headers: NO_STORE },
      );
    }
    if (!(await isActiveCorporateAccount(verified.email))) {
      return NextResponse.json(
        { code: "EXPIRED_OR_INVALID", error: "This one-time link is invalid or has expired." },
        { status: 400, headers: NO_STORE },
      );
    }
    return NextResponse.json({ ok: true, email: verified.email }, { status: 200, headers: NO_STORE });
  }

  if (action === "confirm") {
    const newPassword = typeof input.newPassword === "string" ? input.newPassword : "";
    if (!isStrongPassword(newPassword)) {
      return NextResponse.json(
        {
          code: "WEAK_PASSWORD",
          error: "Password must be at least 10 characters and include both letters and numbers.",
        },
        { status: 400, headers: NO_STORE },
      );
    }

    const verified = await getAuthProvider().verifyPasswordResetCode(oobCode);
    if (!verified.ok || !(await isActiveCorporateAccount(verified.email))) {
      return NextResponse.json(
        { code: "EXPIRED_OR_INVALID", error: "This one-time link is invalid or has expired." },
        { status: 400, headers: NO_STORE },
      );
    }

    const confirmed = await getAuthProvider().confirmPasswordReset(oobCode, newPassword);
    if (!confirmed.ok) {
      const status =
        confirmed.code === "EXPIRED_OR_INVALID" || confirmed.code === "WEAK_PASSWORD"
          ? 400
          : 503;
      return NextResponse.json(
        {
          code: confirmed.code,
          error:
            confirmed.code === "WEAK_PASSWORD"
              ? "Password does not meet security requirements."
              : confirmed.code === "EXPIRED_OR_INVALID"
                ? "This one-time link is invalid, expired, or already used."
                : "Authentication service is temporarily unavailable.",
        },
        { status, headers: NO_STORE },
      );
    }

    await revokeAllSessionsForEmail(confirmed.email, "PASSWORD_RESET");
    await getDb().insert(auditLogs).values({
      id: crypto.randomUUID(),
      action: "USER_PASSWORD_RESET",
      actorId: confirmed.email,
      actorEmail: confirmed.email,
      details: "Completed one-time password setup or reset",
      createdAt: new Date().toISOString(),
    });

    return NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE });
  }

  return NextResponse.json(
    { error: "Invalid action" },
    { status: 400, headers: NO_STORE },
  );
}

export const POST = storageHandler(handlePOST);
