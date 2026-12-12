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
  isEmailRevokedByAdmin,
  isValidSameOriginRequest,
  resolvePublicAppOrigin,
  revokeAllSessionsForEmail,
} from "../../../../lib/auth-session";
import { bootstrapAdminEmail } from "../../../../lib/authorization";
import {
  bindFirestoreToken,
  getActiveFirestoreToken,
  isFirestoreRecordStoreEnabled,
} from "../../../../lib/firestore-context";
import { getFirestoreUser } from "../../../../lib/firestore-users";
import {
  markSetupTokenConsumed,
  verifyPasswordSetupToken,
} from "../../../../lib/password-setup-tokens";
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

function canAccessRecordStoreNow(): boolean {
  return !isFirestoreRecordStoreEnabled() || Boolean(getActiveFirestoreToken());
}

async function canWriteAuditInFirestore(email: string, idToken: string | undefined): Promise<boolean> {
  if (!isFirestoreRecordStoreEnabled()) return true;
  if (!idToken) return false;
  const bootstrap = bootstrapAdminEmail();
  if (bootstrap && email === bootstrap) return true;
  const remote = await getFirestoreUser(email, idToken).catch(() => null);
  return Boolean(remote?.active);
}

async function isActiveCorporateAccount(email: string): Promise<boolean> {
  if (!isAllowedCorporateEmail(email)) return false;
  const bootstrap = bootstrapAdminEmail();
  if (bootstrap && email === bootstrap) return true;
  if (!canAccessRecordStoreNow()) {
    return !(await isEmailRevokedByAdmin(email));
  }
  const [entry] = await getDb()
    .select()
    .from(appUsers)
    .where(eq(appUsers.email, email))
    .limit(1);
  if (entry) return Boolean(entry.active);
  const remote = await getFirestoreUser(email);
  return Boolean(remote?.active);
}

async function isExplicitlyDisabled(email: string): Promise<boolean> {
  const bootstrap = bootstrapAdminEmail();
  if (bootstrap && email === bootstrap) return false;
  if (!canAccessRecordStoreNow()) {
    return await isEmailRevokedByAdmin(email);
  }
  const [entry] = await getDb()
    .select()
    .from(appUsers)
    .where(eq(appUsers.email, email))
    .limit(1);
  if (entry) return !entry.active;
  const remote = await getFirestoreUser(email);
  if (remote) return !remote.active;
  return false;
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
  const setupToken = typeof input.setupToken === "string" ? input.setupToken.trim() : "";

  if (setupToken) {
    const verifiedToken = await verifyPasswordSetupToken(setupToken);
    if (!verifiedToken.ok || (await isExplicitlyDisabled(verifiedToken.email))) {
      return NextResponse.json(
        { code: "EXPIRED_OR_INVALID", error: "This one-time link is invalid or has expired." },
        { status: 400, headers: NO_STORE },
      );
    }

    if (action === "verify") {
      return NextResponse.json(
        { ok: true, email: verifiedToken.email, mode: "setup" },
        { status: 200, headers: NO_STORE },
      );
    }

    if (action === "confirm") {
      const newPassword = typeof input.newPassword === "string" ? input.newPassword : "";
      if (!isStrongPassword(newPassword)) {
        return NextResponse.json(
          {
            code: "WEAK_PASSWORD",
            error:
              "Password must be at least 10 characters and include both letters and numbers.",
          },
          { status: 400, headers: NO_STORE },
        );
      }

      const provider = getAuthProvider();
      if (!provider.provisionOrSetUserPassword) {
        return NextResponse.json(
          {
            code: "PROVIDER_UNAVAILABLE",
            error: "Password setup provider is unavailable.",
          },
          { status: 503, headers: NO_STORE },
        );
      }

      const setupResult = await provider.provisionOrSetUserPassword(
        verifiedToken.email,
        newPassword,
        buildResetContinueUrl(request),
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
                "This account already exists. A fresh password reset link has been sent to your email.",
            },
            { status: 409, headers: NO_STORE },
          );
        }
        return NextResponse.json(
          {
            code: setupResult.code,
            error:
              setupResult.code === "EMAIL_PASSWORD_DISABLED"
                ? "Email/Password sign-in is not enabled in Firebase Authentication yet."
                : "Authentication service is temporarily unavailable.",
          },
          { status: 503, headers: NO_STORE },
        );
      }

      await markSetupTokenConsumed(verifiedToken.tokenHash, verifiedToken.email);
      await revokeAllSessionsForEmail(verifiedToken.email, "PASSWORD_SETUP");
      resetRateLimit(`login:acct:${ip}:${verifiedToken.email}`);

      let postSetupToken = setupResult.idToken;
      if (isFirestoreRecordStoreEnabled() && !postSetupToken) {
        const signInCheck = await provider.signInWithPassword(verifiedToken.email, newPassword);
        if (signInCheck.ok && signInCheck.idToken) {
          postSetupToken = signInCheck.idToken;
        }
      }
      if (postSetupToken) {
        bindFirestoreToken(postSetupToken);
      }

      if (await canWriteAuditInFirestore(verifiedToken.email, postSetupToken)) {
        const now = new Date().toISOString();
        const db = getDb();
        const [localRow] = await db
          .select()
          .from(appUsers)
          .where(eq(appUsers.email, verifiedToken.email))
          .limit(1);

        await db.batch([
          db
            .insert(appUsers)
            .values({
              ...(localRow ?? {}),
              email: verifiedToken.email,
              role: localRow?.role ?? verifiedToken.role,
              active: localRow?.active ?? true,
              updatedAt: now,
              ...(setupResult.uid ? { authProviderUid: setupResult.uid } : {}),
            })
            .onConflictDoUpdate({
              target: appUsers.email,
              set: {
                ...(setupResult.uid ? { authProviderUid: setupResult.uid } : {}),
                updatedAt: now,
              },
            }),
          db.insert(auditLogs).values({
            id: crypto.randomUUID(),
            action: "USER_PASSWORD_SETUP_COMPLETED",
            actorId: setupResult.uid ?? verifiedToken.email,
            actorEmail: verifiedToken.email,
            details: JSON.stringify({
              email: verifiedToken.email,
              providerAccountCreated: setupResult.created,
            }),
            createdAt: now,
          }),
        ]);
      }

      return NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE });
    }

    return NextResponse.json(
      { error: "Invalid action" },
      { status: 400, headers: NO_STORE },
    );
  }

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
    resetRateLimit(`login:acct:${ip}:${confirmed.email}`);

    let postResetToken = getActiveFirestoreToken();
    if (isFirestoreRecordStoreEnabled() && !postResetToken) {
      const signInCheck = await getAuthProvider().signInWithPassword(confirmed.email, newPassword);
      if (signInCheck.ok && signInCheck.idToken) {
        postResetToken = signInCheck.idToken;
        bindFirestoreToken(postResetToken);
      }
    }

    if (await canWriteAuditInFirestore(confirmed.email, postResetToken)) {
      await getDb().insert(auditLogs).values({
        id: crypto.randomUUID(),
        action: "USER_PASSWORD_RESET",
        actorId: confirmed.email,
        actorEmail: confirmed.email,
        details: "Completed one-time password setup or reset",
        createdAt: new Date().toISOString(),
      });
    }

    return NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE });
  }

  return NextResponse.json(
    { error: "Invalid action" },
    { status: 400, headers: NO_STORE },
  );
}

export const POST = storageHandler(handlePOST);
