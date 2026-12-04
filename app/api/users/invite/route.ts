import { NextResponse } from "next/server";
import { getDb, storageHandler } from "../../../../db";
import { appUsers, auditLogs } from "../../../../db/schema";
import { eq } from "../../../../db/query";
import {
  getAuthProvider,
  getAuthProviderConfig,
  isAllowedCorporateEmail,
  isPasswordAuthConfigured,
  normalizeEmailAddress,
} from "../../../../lib/auth-provider";
import { bootstrapAdminEmail, requireApiAdmin } from "../../../../lib/authorization";
import { readJsonObject, requestInputResponse } from "../../../../lib/request-input";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function buildResetContinueUrl(request: Request): string | undefined {
  const configuredOrigin = getAuthProviderConfig().publicOrigin;
  if (configuredOrigin) return `${configuredOrigin}/reset-password`;
  try {
    const url = new URL(request.url);
    const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const host = forwardedHost || request.headers.get("host")?.trim() || url.host;
    const proto = forwardedProto || url.protocol.replace(/:$/, "");
    if (host && (proto === "https" || proto === "http")) {
      return `${proto}://${host}/reset-password`;
    }
  } catch {
    // Ignore malformed URL
  }
  return undefined;
}

async function handlePOST(request: Request) {
  const auth = await requireApiAdmin(request);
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

  const db = getDb();
  const bootstrapAdmin = bootstrapAdminEmail();
  const isBootstrap = Boolean(bootstrapAdmin && email === bootstrapAdmin);
  const [existing] = await db
    .select()
    .from(appUsers)
    .where(eq(appUsers.email, email))
    .limit(1);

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

  const result = await getAuthProvider().ensureUserAndSendInvite(
    email,
    buildResetContinueUrl(request),
  );
  if (!result.ok) {
    const message =
      result.code === "EMAIL_PASSWORD_DISABLED"
        ? "Email/Password sign-in is not turned on in Firebase Authentication yet."
        : result.code === "ADMIN_CREDENTIALS_MISSING"
          ? "Add this employee email in Firebase Console -> Authentication -> Users first, then send the setup link again."
          : "Unable to send password setup invitation via the authentication provider.";
    return NextResponse.json(
      { code: result.code, error: message },
      { status: 503, headers: NO_STORE },
    );
  }

  const now = new Date().toISOString();
  const nextUid = existing?.authProviderUid ?? result.uid;
  await db.batch([
    db
      .insert(appUsers)
      .values({
        ...(existing ?? {}),
        email,
        role: existing?.role ?? (isBootstrap ? "ADMIN" : "USER"),
        active: existing?.active ?? true,
        updatedAt: now,
        ...(nextUid ? { authProviderUid: nextUid } : {}),
        inviteSentAt: now,
      })
      .onConflictDoUpdate({
        target: appUsers.email,
        set: {
          ...(nextUid ? { authProviderUid: nextUid } : {}),
          inviteSentAt: now,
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
        providerAccountCreated: result.created,
        mode: result.mode ?? "admin_provisioned",
        sentAt: now,
      }),
      createdAt: now,
    }),
  ]);

  return NextResponse.json(
    {
      ok: true,
      email,
      inviteSentAt: now,
      created: result.created,
      mode: result.mode ?? "admin_provisioned",
    },
    { status: 200, headers: NO_STORE },
  );
}

export const POST = storageHandler(handlePOST);
