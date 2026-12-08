import { NextResponse } from "next/server";
import { getDb, storageHandler } from "../../../../db";
import { appUsers, auditLogs } from "../../../../db/schema";
import { eq } from "../../../../db/query";
import {
  getAuthProvider,
  getAuthProviderConfig,
  isAllowedCorporateEmail,
  isPasswordAuthConfigured,
  isUsingTestAuthProvider,
  normalizeEmailAddress,
} from "../../../../lib/auth-provider";
import { bootstrapAdminEmail, requireApiSuperAdmin } from "../../../../lib/authorization";
import {
  extractFirebaseIdTokenFromRequest,
  getFirestoreUser,
  recordFirestoreSetupToken,
  upsertFirestoreUser,
} from "../../../../lib/firestore-users";
import { createPasswordSetupToken } from "../../../../lib/password-setup-tokens";
import { readJsonObject, requestInputResponse } from "../../../../lib/request-input";
import { sendWelcomeInviteEmail } from "../../../../lib/welcome-email";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function buildPublicOrigin(request: Request): string {
  const configuredOrigin = getAuthProviderConfig().publicOrigin;
  if (configuredOrigin) return configuredOrigin;
  try {
    const url = new URL(request.url);
    const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const host = forwardedHost || request.headers.get("host")?.trim() || url.host;
    const proto = forwardedProto || url.protocol.replace(/:$/, "");
    if (host && (proto === "https" || proto === "http")) {
      return `${proto}://${host}`;
    }
  } catch {
    // Ignore malformed URL
  }
  return "https://optima-training.com";
}

async function handlePOST(request: Request) {
  const auth = await requireApiSuperAdmin(request);
  if (!auth.ok) return auth.response;

  let input: Record<string, unknown>;
  try {
    input = await readJsonObject(request, 8192);
  } catch (error) {
    return (
      requestInputResponse(error) ??
      NextResponse.json(
        { error: "Unable to read invite request" },
        { status: 400, headers: NO_STORE },
      )
    );
  }

  const email = normalizeEmailAddress(typeof input.email === "string" ? input.email : "");
  if (!isAllowedCorporateEmail(email)) {
    return NextResponse.json(
      { error: "Only active @optima-training.com accounts can receive setup invitations." },
      { status: 400, headers: NO_STORE },
    );
  }

  const idToken = auth.firebaseIdToken ?? extractFirebaseIdTokenFromRequest(request);
  const db = getDb();
  const bootstrapAdmin = bootstrapAdminEmail();
  const isBootstrap = Boolean(bootstrapAdmin && email === bootstrapAdmin);
  const [localExisting] = await db
    .select()
    .from(appUsers)
    .where(eq(appUsers.email, email))
    .limit(1);
  const remoteExisting = localExisting ? null : await getFirestoreUser(email, idToken);
  const existing = localExisting ?? remoteExisting;

  if (!isBootstrap && (!existing || !existing.active)) {
    return NextResponse.json(
      { error: "Add and enable this user before sending a password setup link." },
      { status: 400, headers: NO_STORE },
    );
  }

  if (!isPasswordAuthConfigured()) {
    return NextResponse.json(
      {
        code: "AUTH_NOT_CONFIGURED",
        error: "Email and password authentication provider is not configured yet.",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  const role: "ADMIN" | "USER" =
    isBootstrap || existing?.role === "ADMIN" ? "ADMIN" : "USER";
  const origin = buildPublicOrigin(request);
  const continueUrl = `${origin}/reset-password`;

  let providerCreated = false;
  let providerUid: string | undefined = existing?.authProviderUid || undefined;

  // Preserve test-harness mock provider verification when running isolated auth tests.
  if (isUsingTestAuthProvider()) {
    const providerResult = await getAuthProvider().ensureUserAndSendInvite(
      email,
      continueUrl,
    );
    if (!providerResult.ok) {
      return NextResponse.json(
        {
          code: providerResult.code,
          error: "Unable to send password setup invitation via the authentication provider.",
        },
        { status: 503, headers: NO_STORE },
      );
    }
    providerCreated = providerResult.created;
    providerUid = providerUid ?? providerResult.uid;
  }

  const issued = createPasswordSetupToken({ email, role, ttlHours: 24 });
  const setupUrl = `${continueUrl}?setupToken=${encodeURIComponent(issued.token)}`;

  await recordFirestoreSetupToken(
    {
      tokenHash: issued.tokenHash,
      email,
      createdByEmail: auth.user.email,
      createdAt: issued.createdAt,
      expiresAt: issued.expiresAt,
      usedAt: "",
    },
    idToken,
  );

  const emailResult = await sendWelcomeInviteEmail({
    recipientEmail: email,
    role,
    setupUrl,
    invitedByEmail: auth.user.email,
    expiresHours: 24,
  });

  const now = new Date().toISOString();
  const nextInviteSentAt = emailResult.sent
    ? now
    : existing?.inviteSentAt || now;

  await db.batch([
    db
      .insert(appUsers)
      .values({
        ...(localExisting ?? {}),
        email,
        role,
        active: existing?.active ?? true,
        updatedAt: now,
        ...(providerUid ? { authProviderUid: providerUid } : {}),
        inviteSentAt: nextInviteSentAt,
      })
      .onConflictDoUpdate({
        target: appUsers.email,
        set: {
          ...(providerUid ? { authProviderUid: providerUid } : {}),
          inviteSentAt: nextInviteSentAt,
          updatedAt: now,
        },
      }),
    db.insert(auditLogs).values({
      id: crypto.randomUUID(),
      action: "USER_INVITE_SENT",
      actorId: auth.user.userId,
      actorEmail: auth.user.email,
      details: JSON.stringify({
        targetEmail: email,
        providerAccountCreated: providerCreated,
        mailProvider: emailResult.provider,
        emailSent: emailResult.sent,
        sentAt: now,
      }),
      createdAt: now,
    }),
  ]);

  await upsertFirestoreUser(
    {
      email,
      role,
      active: existing?.active ?? true,
      authProviderUid: providerUid ?? "",
      legacyUserId: existing?.legacyUserId ?? "",
      inviteSentAt: nextInviteSentAt,
      updatedAt: now,
      updatedByEmail: auth.user.email,
    },
    idToken,
  );

  return NextResponse.json(
    {
      ok: true,
      email,
      inviteSentAt: nextInviteSentAt,
      created: providerCreated,
      sent: emailResult.sent,
      provider: emailResult.provider,
      ...(emailResult.sent
        ? {}
        : {
            setupUrl,
            emailPreview: emailResult.rendered,
            error: emailResult.error,
          }),
    },
    { status: 200, headers: NO_STORE },
  );
}

export const POST = storageHandler(handlePOST);
