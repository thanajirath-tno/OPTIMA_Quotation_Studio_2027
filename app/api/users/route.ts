import { storageHandler, getDb } from "../../../db";
import { asc, eq } from "../../../db/query";
import { appUsers, auditLogs } from "../../../db/schema";
import {
  bootstrapAdminEmail,
  normalizedEmail,
  requireApiSuperAdmin,
  systemSettingsRowEmail,
} from "../../../lib/authorization";
import {
  getAuthProviderConfig,
  isAllowedCorporateEmail,
  isPasswordAuthConfigured,
} from "../../../lib/auth-provider";
import { revokeAllSessionsForEmail } from "../../../lib/auth-session";
import {
  deleteFirestoreUser,
  extractFirebaseIdTokenFromRequest,
  isFirestoreUsersConfigured,
  listFirestoreUsersWithStatus,
  recordFirestoreSetupToken,
  upsertFirestoreUser,
} from "../../../lib/firestore-users";
import { createPasswordSetupToken } from "../../../lib/password-setup-tokens";
import { readJsonObject, requestInputResponse } from "../../../lib/request-input";
import {
  getMailProviderStatus,
  sendWelcomeInviteEmail,
} from "../../../lib/welcome-email";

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

interface MergedUserRecord {
  email: string;
  role: "ADMIN" | "USER";
  active: boolean;
  updatedAt?: string;
  authProviderUid?: string;
  legacyUserId?: string;
  inviteSentAt?: string | null;
  identityConflict?: {
    attemptedUid: string;
    detectedAt: string;
    reason: string;
  } | null;
}

async function loadMergedUsers(idToken?: string): Promise<{
  users: MergedUserRecord[];
  firestoreSynced: boolean;
  firestoreError?: string;
  firestoreDetail?: string;
}> {
  const [localUsers, remoteResult] = await Promise.all([
    getDb().select().from(appUsers).orderBy(asc(appUsers.email)),
    listFirestoreUsersWithStatus(idToken),
  ]);

  const byEmail = new Map<string, MergedUserRecord>();
  for (const row of localUsers) {
    const email = normalizedEmail(row.email);
    byEmail.set(email, {
      email,
      role: row.role === "ADMIN" ? "ADMIN" : "USER",
      active: Boolean(row.active),
      updatedAt: row.updatedAt,
      authProviderUid: row.authProviderUid ?? undefined,
      legacyUserId: row.legacyUserId ?? undefined,
      inviteSentAt: row.inviteSentAt ?? null,
      identityConflict: row.identityConflict ?? null,
    });
  }

  if (remoteResult.ok) {
    for (const remote of remoteResult.users) {
      const email = normalizedEmail(remote.email);
      const local = byEmail.get(email);
      if (!local) {
        byEmail.set(email, {
          email,
          role: remote.role,
          active: remote.active,
          updatedAt: remote.updatedAt,
          authProviderUid: remote.authProviderUid || undefined,
          legacyUserId: remote.legacyUserId || undefined,
          inviteSentAt: remote.inviteSentAt || null,
          identityConflict: null,
        });
      } else {
        const remoteIsNewer =
          Boolean(remote.updatedAt) &&
          (!local.updatedAt || remote.updatedAt >= local.updatedAt);
        byEmail.set(email, {
          email,
          role: remoteIsNewer ? remote.role : local.role,
          active: remoteIsNewer ? remote.active : local.active,
          updatedAt: remoteIsNewer ? remote.updatedAt : local.updatedAt,
          authProviderUid: local.authProviderUid || remote.authProviderUid || undefined,
          legacyUserId: local.legacyUserId || remote.legacyUserId || undefined,
          inviteSentAt:
            (remoteIsNewer ? remote.inviteSentAt : local.inviteSentAt) ||
            local.inviteSentAt ||
            remote.inviteSentAt ||
            null,
          identityConflict: local.identityConflict ?? null,
        });
      }
    }
  }

  const firestoreConfigured = isFirestoreUsersConfigured();
  return {
    users: Array.from(byEmail.values()).sort((a, b) => a.email.localeCompare(b.email)),
    firestoreSynced: !firestoreConfigured || remoteResult.ok,
    firestoreError:
      firestoreConfigured && !remoteResult.ok ? remoteResult.error : undefined,
    firestoreDetail:
      firestoreConfigured && !remoteResult.ok ? remoteResult.detail : undefined,
  };
}

async function handleGET(request: Request) {
  const auth = await requireApiSuperAdmin(request);
  if (!auth.ok) return auth.response;

  const idToken = auth.firebaseIdToken ?? extractFirebaseIdTokenFromRequest(request);
  const { users, firestoreSynced, firestoreError, firestoreDetail } =
    await loadMergedUsers(idToken);
  const bootstrapAdmin = bootstrapAdminEmail();
  const bootstrapEntry = bootstrapAdmin
    ? users.find((x) => x.email === bootstrapAdmin)
    : undefined;

  const list = [
    ...(bootstrapAdmin
      ? [
          {
            email: bootstrapAdmin,
            role: "ADMIN",
            active: true,
            protected: true,
            updatedAt: bootstrapEntry?.updatedAt,
            authLinked: Boolean(bootstrapEntry?.authProviderUid),
            inviteSentAt: bootstrapEntry?.inviteSentAt ?? null,
            identityConflict: bootstrapEntry?.identityConflict ?? null,
          },
        ]
      : []),
    ...users
      .filter(
        (x) =>
          x.email !== bootstrapAdmin &&
          x.email !== "bootstrap-admin@example.invalid",
      )
      .map((x) => ({
        email: x.email,
        role: x.role,
        active: x.active,
        updatedAt: x.updatedAt,
        authLinked: Boolean(x.authProviderUid),
        inviteSentAt: x.inviteSentAt ?? null,
        identityConflict: x.identityConflict ?? null,
      })),
  ];

  return Response.json(
    {
      users: list,
      providerConfigured: isPasswordAuthConfigured(),
      mailProvider: getMailProviderStatus(),
      firestoreSynced,
      ...(firestoreError ? { firestoreError } : {}),
      ...(firestoreDetail ? { firestoreDetail } : {}),
    },
    { headers: NO_STORE },
  );
}

async function handlePOST(request: Request) {
  const auth = await requireApiSuperAdmin(request);
  if (!auth.ok) return auth.response;
  const user = auth.user;

  let input: Record<string, unknown>;
  try {
    input = await readJsonObject(request, 64 * 1024);
  } catch (error) {
    return (
      requestInputResponse(error) ??
      Response.json(
        { error: "Unable to read user details" },
        { status: 500, headers: NO_STORE },
      )
    );
  }

  if (typeof input.email !== "string" || typeof input.role !== "string") {
    return Response.json(
      { error: "Invalid user details" },
      { status: 400, headers: NO_STORE },
    );
  }

  const email = normalizedEmail(input.email);
  const role = String(input.role);
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    email.length > 254 ||
    !["ADMIN", "USER"].includes(role) ||
    typeof input.active !== "boolean"
  ) {
    return Response.json(
      { error: "Invalid user details" },
      { status: 400, headers: NO_STORE },
    );
  }

  const typedRole: "ADMIN" | "USER" = role === "ADMIN" ? "ADMIN" : "USER";

  // Enforce corporate email domain in normal runtime (isolated legacy test harness may opt into non-domain test emails).
  if (process.env.OPTIMA_TRUST_OAI_HEADERS !== "1" && !isAllowedCorporateEmail(email)) {
    return Response.json(
      { error: "Only @optima-training.com company emails can be added." },
      { status: 400, headers: NO_STORE },
    );
  }

  const bootstrapAdmin = bootstrapAdminEmail();
  if (
    (bootstrapAdmin && email === bootstrapAdmin) ||
    (email === normalizedEmail(user.email) && (!input.active || typedRole !== "ADMIN"))
  ) {
    return Response.json(
      { error: "Cannot remove your own administrator access" },
      { status: 400, headers: NO_STORE },
    );
  }

  const idToken = auth.firebaseIdToken ?? extractFirebaseIdTokenFromRequest(request);
  const db = getDb();
  const { users: allUsers } = await loadMergedUsers(idToken);
  const existing = allUsers.find((entry) => entry.email === email);

  // Never allow disabling or demoting the last active ADMIN in the system.
  const activeAdmins = new Set<string>();
  if (bootstrapAdmin) activeAdmins.add(bootstrapAdmin);
  for (const entry of allUsers) {
    if (entry.active && entry.role === "ADMIN") activeAdmins.add(entry.email);
  }
  const currentlyActiveAdmin = activeAdmins.has(email);
  const willStayActiveAdmin = input.active && typedRole === "ADMIN";
  if (currentlyActiveAdmin && !willStayActiveAdmin && activeAdmins.size <= 1) {
    return Response.json(
      { error: "Cannot disable or demote the last active administrator" },
      { status: 400, headers: NO_STORE },
    );
  }

  const now = new Date().toISOString();
  const isNew = !existing;
  const action = isNew ? "USER_ADDED" : "USER_ACCESS_UPDATED";
  const auditDetails = JSON.stringify({
    targetEmail: email,
    before: existing ? { role: existing.role, active: existing.active } : null,
    after: { role: typedRole, active: input.active },
    changedAt: now,
  });

  // Persist durably to Cloud Firestore FIRST when configured so we never report success
  // for an ephemeral-only write that would vanish on logout or container recycle.
  const firestoreConfigured = isFirestoreUsersConfigured();
  const clientPersisted = input.clientPersistedToFirestore === true;
  let nextInviteSentAt = existing?.inviteSentAt ?? "";

  if (firestoreConfigured) {
    const initialWrite = await upsertFirestoreUser(
      {
        email,
        role: typedRole,
        active: input.active,
        authProviderUid: existing?.authProviderUid ?? "",
        legacyUserId: existing?.legacyUserId ?? "",
        inviteSentAt: nextInviteSentAt,
        updatedAt: now,
        updatedByEmail: user.email,
      },
      idToken,
    );
    if (!initialWrite.ok && !clientPersisted) {
      const authMissing =
        initialWrite.error === "FIRESTORE_AUTH_MISSING" ||
        initialWrite.error === "FIRESTORE_WRITE_401";
      const detailSuffix = initialWrite.detail ? ` — ${initialWrite.detail}` : "";
      return Response.json(
        {
          code: initialWrite.error ?? "FIRESTORE_WRITE_FAILED",
          detail: initialWrite.detail,
          error: authMissing
            ? "เซสชันปัจจุบันยังไม่ได้เชื่อมกับฐานข้อมูล Cloud Firestore กรุณาออกจากระบบแล้วเข้าสู่ระบบใหม่อีกครั้งก่อนเพิ่มผู้ใช้ / Session needs to reconnect to Cloud Firestore — please sign out and sign in again, then retry."
            : `ไม่สามารถบันทึกผู้ใช้ลงฐานข้อมูล Cloud Firestore ได้ (${initialWrite.error ?? "error"}${detailSuffix}) กรุณาลองใหม่อีกครั้ง / Could not persist user to Cloud Firestore (${initialWrite.error ?? "error"}${detailSuffix}).`,
        },
        { status: authMissing ? 401 : 503, headers: NO_STORE },
      );
    }
  }

  const shouldSendInvite =
    isNew &&
    input.active &&
    input.sendInvite !== false &&
    process.env.OPTIMA_TRUST_OAI_HEADERS !== "1" &&
    isAllowedCorporateEmail(email);

  let invitePayload:
    | {
        sent: boolean;
        provider: "resend" | "smtp" | "none";
        inviteSentAt: string | null;
        setupUrl?: string;
        emailPreview?: { subject: string; html: string; text: string };
        error?: string;
        setupTokenRecord?: {
          tokenHash: string;
          email: string;
          createdByEmail: string;
          createdAt: string;
          expiresAt: string;
          usedAt: string;
        };
      }
    | undefined;

  if (shouldSendInvite) {
    const issued = createPasswordSetupToken({ email, role: typedRole, ttlHours: 24 });
    const setupUrl = `${buildPublicOrigin(request)}/reset-password?setupToken=${encodeURIComponent(issued.token)}`;
    const setupTokenRecord = {
      tokenHash: issued.tokenHash,
      email,
      createdByEmail: user.email,
      createdAt: issued.createdAt,
      expiresAt: issued.expiresAt,
      usedAt: "",
    };

    const recordedToken = await recordFirestoreSetupToken(setupTokenRecord, idToken);

    const emailResult = await sendWelcomeInviteEmail({
      recipientEmail: email,
      role: typedRole,
      setupUrl,
      invitedByEmail: user.email,
      expiresHours: 24,
    });

    if (emailResult.sent) {
      nextInviteSentAt = now;
      if (firestoreConfigured) {
        await upsertFirestoreUser(
          {
            email,
            role: typedRole,
            active: input.active,
            authProviderUid: "",
            legacyUserId: "",
            inviteSentAt: nextInviteSentAt,
            updatedAt: now,
            updatedByEmail: user.email,
          },
          idToken,
        );
      }
    }

    invitePayload = {
      sent: emailResult.sent,
      provider: emailResult.provider,
      inviteSentAt: emailResult.sent ? now : null,
      ...(!recordedToken ? { setupTokenRecord } : {}),
      ...(emailResult.sent
        ? {}
        : {
            setupUrl,
            emailPreview: emailResult.rendered,
            error: emailResult.error,
          }),
    };
  }

  const batchOps = [
    db
      .insert(appUsers)
      .values({
        email,
        role: typedRole,
        active: input.active,
        updatedAt: now,
        ...(existing?.authProviderUid ? { authProviderUid: existing.authProviderUid } : {}),
        ...(existing?.legacyUserId ? { legacyUserId: existing.legacyUserId } : {}),
        ...(nextInviteSentAt ? { inviteSentAt: nextInviteSentAt } : {}),
      })
      .onConflictDoUpdate({
        target: appUsers.email,
        set: {
          role: typedRole,
          active: input.active,
          updatedAt: now,
          ...(nextInviteSentAt ? { inviteSentAt: nextInviteSentAt } : {}),
        },
      }),
    db.insert(auditLogs).values({
      id: crypto.randomUUID(),
      action,
      actorId: user.userId,
      actorEmail: user.email,
      details: auditDetails,
      createdAt: now,
    }),
  ];

  if (invitePayload?.sent) {
    batchOps.push(
      db.insert(auditLogs).values({
        id: crypto.randomUUID(),
        action: "USER_WELCOME_EMAIL_SENT",
        actorId: user.userId,
        actorEmail: user.email,
        details: JSON.stringify({
          targetEmail: email,
          provider: invitePayload.provider,
          sentAt: now,
        }),
        createdAt: now,
      }),
    );
  }

  await db.batch(batchOps);

  if (!input.active) {
    await revokeAllSessionsForEmail(email, "ACCOUNT_DISABLED");
  }

  return Response.json(
    {
      email,
      role: typedRole,
      active: input.active,
      inviteSentAt: nextInviteSentAt || null,
      persistedToFirestore: firestoreConfigured,
      ...(invitePayload ? { invite: invitePayload } : {}),
    },
    { headers: NO_STORE },
  );
}

async function handleDELETE(request: Request) {
  const auth = await requireApiSuperAdmin(request);
  if (!auth.ok) return auth.response;
  const user = auth.user;

  let rawEmail = new URL(request.url).searchParams.get("email") ?? "";
  let clientDeleted = false;
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!rawEmail || contentType.includes("application/json")) {
    try {
      const input = await readJsonObject(request, 8192);
      if (!rawEmail && typeof input.email === "string") rawEmail = input.email;
      clientDeleted = input.clientDeletedFromFirestore === true;
    } catch (error) {
      if (!rawEmail) {
        return (
          requestInputResponse(error) ??
          Response.json(
            { error: "Invalid delete user request" },
            { status: 400, headers: NO_STORE },
          )
        );
      }
    }
  }

  const email = normalizedEmail(rawEmail);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return Response.json(
      { error: "Invalid user email" },
      { status: 400, headers: NO_STORE },
    );
  }

  const bootstrapAdmin = bootstrapAdminEmail();
  if (
    email === bootstrapAdmin ||
    email === normalizedEmail(user.email) ||
    email === systemSettingsRowEmail() ||
    email === "bootstrap-admin@example.invalid"
  ) {
    return Response.json(
      { error: "Cannot delete the protected Super Admin account" },
      { status: 400, headers: NO_STORE },
    );
  }

  const idToken = auth.firebaseIdToken ?? extractFirebaseIdTokenFromRequest(request);
  const firestoreConfigured = isFirestoreUsersConfigured();
  if (firestoreConfigured) {
    const remoteDelete = await deleteFirestoreUser(email, idToken);
    if (!remoteDelete.ok && !clientDeleted) {
      const authMissing =
        remoteDelete.error === "FIRESTORE_AUTH_MISSING" ||
        remoteDelete.error === "FIRESTORE_DELETE_401";
      const detailSuffix = remoteDelete.detail ? ` — ${remoteDelete.detail}` : "";
      return Response.json(
        {
          code: remoteDelete.error ?? "FIRESTORE_DELETE_FAILED",
          detail: remoteDelete.detail,
          error: authMissing
            ? "เซสชันปัจจุบันยังไม่ได้เชื่อมกับฐานข้อมูล Cloud Firestore กรุณาออกจากระบบแล้วเข้าสู่ระบบใหม่ / Session needs to reconnect to Cloud Firestore."
            : `ไม่สามารถลบผู้ใช้จากฐานข้อมูล Cloud Firestore ได้ (${remoteDelete.error ?? "error"}${detailSuffix})`,
        },
        { status: authMissing ? 401 : 503, headers: NO_STORE },
      );
    }
  }

  const now = new Date().toISOString();
  const db = getDb();
  await db.batch([
    db.delete(appUsers).where(eq(appUsers.email, email)),
    db.insert(auditLogs).values({
      id: crypto.randomUUID(),
      action: "USER_DELETED",
      actorId: user.userId,
      actorEmail: user.email,
      details: JSON.stringify({ targetEmail: email, deletedAt: now }),
      createdAt: now,
    }),
  ]);

  await revokeAllSessionsForEmail(email, "ACCOUNT_DISABLED");

  return Response.json(
    { ok: true, deleted: true, email },
    { headers: NO_STORE },
  );
}

export const GET = storageHandler(handleGET);
export const POST = storageHandler(handlePOST);
export const DELETE = storageHandler(handleDELETE);
