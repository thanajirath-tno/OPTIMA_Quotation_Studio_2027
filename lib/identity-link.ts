import { getDb, storageHandler } from "../db";
import { appUsers, auditLogs, documents } from "../db/schema";
import { eq } from "../db/query";
import { bootstrapAdminEmail, normalizedEmail } from "./authorization";
import { isAllowedCorporateEmail } from "./auth-provider";
import { getFirestoreUser, upsertFirestoreUser } from "./firestore-users";

export type IdentityLinkOutcome =
  | {
      ok: true;
      userId: string;
      email: string;
      role: "ADMIN" | "USER";
      displayName: string;
    }
  | {
      ok: false;
      reason: "DOMAIN_NOT_ALLOWED" | "NOT_ENROLLED" | "DISABLED" | "IDENTITY_CONFLICT";
    };

function isMeaningfulLegacyId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value !== "optima-local-admin"
  );
}

async function persistIdentityConflict(input: {
  email: string;
  role: "ADMIN" | "USER";
  attemptedUid: string;
  reason: string;
  auditDetails: Record<string, unknown>;
  now: string;
}): Promise<void> {
  const commitConflict = storageHandler(async () => {
    const db = getDb();
    const [current] = await db
      .select()
      .from(appUsers)
      .where(eq(appUsers.email, input.email))
      .limit(1);
    const conflict = {
      attemptedUid: input.attemptedUid,
      detectedAt: input.now,
      reason: input.reason,
    };
    await db.batch([
      db
        .insert(appUsers)
        .values({
          ...(current ?? {}),
          email: input.email,
          role: current?.role ?? input.role,
          active: current?.active ?? true,
          updatedAt: input.now,
          identityConflict: conflict,
        })
        .onConflictDoUpdate({
          target: appUsers.email,
          set: { identityConflict: conflict, updatedAt: input.now },
        }),
      db.insert(auditLogs).values({
        id: crypto.randomUUID(),
        action: "USER_IDENTITY_CONFLICT",
        actorId: input.attemptedUid,
        actorEmail: input.email,
        details: JSON.stringify(input.auditDetails),
        createdAt: input.now,
      }),
    ]);
    return new Response(null, { status: 204 });
  });
  await commitConflict();
}

export async function resolveAndLinkUserIdentity(input: {
  email: string;
  authUid: string;
  displayName: string;
  idToken?: string;
}): Promise<IdentityLinkOutcome> {
  const email = normalizedEmail(input.email);
  if (!isAllowedCorporateEmail(email)) {
    return { ok: false, reason: "DOMAIN_NOT_ALLOWED" };
  }

  const db = getDb();
  const bootstrapAdmin = bootstrapAdminEmail();
  const isBootstrap = Boolean(bootstrapAdmin && email === bootstrapAdmin);
  const [localExisting] = await db
    .select()
    .from(appUsers)
    .where(eq(appUsers.email, email))
    .limit(1);

  const remoteUser = await getFirestoreUser(email, input.idToken);
  let existing = localExisting;

  // Hydrate or refresh local directory row from persistent Firestore when available.
  if (
    remoteUser &&
    (!localExisting ||
      (remoteUser.updatedAt &&
        (!localExisting.updatedAt || remoteUser.updatedAt > localExisting.updatedAt)))
  ) {
    const mergedRow = {
      ...(localExisting ?? {}),
      email,
      role: remoteUser.role,
      active: remoteUser.active,
      updatedAt: remoteUser.updatedAt || new Date().toISOString(),
      ...(remoteUser.authProviderUid
        ? { authProviderUid: remoteUser.authProviderUid }
        : {}),
      ...(remoteUser.legacyUserId ? { legacyUserId: remoteUser.legacyUserId } : {}),
      ...(remoteUser.inviteSentAt ? { inviteSentAt: remoteUser.inviteSentAt } : {}),
    };
    await db
      .insert(appUsers)
      .values(mergedRow)
      .onConflictDoUpdate({
        target: appUsers.email,
        set: {
          role: mergedRow.role,
          active: mergedRow.active,
          updatedAt: mergedRow.updatedAt,
          ...(mergedRow.authProviderUid
            ? { authProviderUid: mergedRow.authProviderUid }
            : {}),
          ...(mergedRow.legacyUserId ? { legacyUserId: mergedRow.legacyUserId } : {}),
          ...(mergedRow.inviteSentAt ? { inviteSentAt: mergedRow.inviteSentAt } : {}),
        },
      });
    const [refreshed] = await db
      .select()
      .from(appUsers)
      .where(eq(appUsers.email, email))
      .limit(1);
    existing = refreshed ?? localExisting;
  }

  if (!existing && !isBootstrap) {
    return { ok: false, reason: "NOT_ENROLLED" };
  }
  if (existing && !existing.active && !isBootstrap) {
    return { ok: false, reason: "DISABLED" };
  }

  const role: "ADMIN" | "USER" = isBootstrap
    ? "ADMIN"
    : existing?.role === "ADMIN"
      ? "ADMIN"
      : "USER";
  const now = new Date().toISOString();

  // If already linked to a different provider UID, refuse silent merge for regular accounts.
  // For the Bootstrap Super Admin, allow re-linking to the verified Firebase Auth UID so the sole
  // Super Admin can never be permanently locked out if their Auth account was recreated.
  const needsSuperAdminRelink = Boolean(
    isBootstrap && existing?.authProviderUid && existing.authProviderUid !== input.authUid,
  );
  if (existing?.authProviderUid && existing.authProviderUid !== input.authUid && !isBootstrap) {
    await persistIdentityConflict({
      email,
      role,
      attemptedUid: input.authUid,
      reason: "PROVIDER_UID_MISMATCH",
      auditDetails: {
        email,
        reason: "PROVIDER_UID_MISMATCH",
        existingUid: existing.authProviderUid,
        attemptedUid: input.authUid,
      },
      now,
    });
    return { ok: false, reason: "IDENTITY_CONFLICT" };
  }

  // First-time linking (or Super Admin re-link): preserve existing legacy user ID if unambiguous.
  let resolvedUserId = existing?.legacyUserId;
  if (!existing?.authProviderUid || needsSuperAdminRelink) {
    if (!resolvedUserId) {
      const legacyIds = new Set<string>();
      const [docs, logs] = await Promise.all([
        db.select().from(documents),
        db.select().from(auditLogs),
      ]);
      for (const doc of docs) {
        if (normalizedEmail(doc.createdByEmail) === email && isMeaningfulLegacyId(doc.createdById)) {
          legacyIds.add(doc.createdById);
        }
        if (normalizedEmail(doc.updatedByEmail) === email && isMeaningfulLegacyId(doc.updatedById)) {
          legacyIds.add(doc.updatedById);
        }
      }
      for (const log of logs) {
        if (normalizedEmail(log.actorEmail) === email && isMeaningfulLegacyId(log.actorId)) {
          legacyIds.add(log.actorId);
        }
      }

      if (legacyIds.size > 1 && !isBootstrap) {
        await persistIdentityConflict({
          email,
          role,
          attemptedUid: input.authUid,
          reason: "MULTIPLE_LEGACY_IDS",
          auditDetails: {
            email,
            reason: "MULTIPLE_LEGACY_IDS",
            legacyIdCount: legacyIds.size,
          },
          now,
        });
        return { ok: false, reason: "IDENTITY_CONFLICT" };
      }

      resolvedUserId = legacyIds.size === 1 ? Array.from(legacyIds)[0] : input.authUid;
    }

    await db.batch([
      db
        .insert(appUsers)
        .values({
          ...(existing ?? {}),
          email,
          role,
          active: true,
          updatedAt: now,
          legacyUserId: resolvedUserId,
          authProviderUid: input.authUid,
          authLinkedAt: now,
          identityConflict: null,
        })
        .onConflictDoUpdate({
          target: appUsers.email,
          set: {
            legacyUserId: resolvedUserId,
            authProviderUid: input.authUid,
            authLinkedAt: now,
            identityConflict: null,
            updatedAt: now,
          },
        }),
      db.insert(auditLogs).values({
        id: crypto.randomUUID(),
        action: "USER_IDENTITY_LINKED",
        actorId: resolvedUserId,
        actorEmail: email,
        details: JSON.stringify({
          email,
          preservedLegacyId: resolvedUserId !== input.authUid,
        }),
        createdAt: now,
      }),
    ]);

    // Mirror linked UID back to Firestore when server/admin permissions allow it.
    await upsertFirestoreUser(
      {
        email,
        role,
        active: true,
        authProviderUid: input.authUid,
        legacyUserId: resolvedUserId ?? "",
        inviteSentAt: existing?.inviteSentAt ?? "",
        updatedAt: now,
        updatedByEmail: email,
      },
      input.idToken,
    ).catch(() => {});
  } else if (isBootstrap && (!remoteUser || remoteUser.role !== "ADMIN" || !remoteUser.active)) {
    // Ensure bootstrap super admin is always recorded as an active ADMIN in Firestore app_users.
    await upsertFirestoreUser(
      {
        email,
        role: "ADMIN",
        active: true,
        authProviderUid: existing?.authProviderUid || input.authUid,
        legacyUserId: existing?.legacyUserId || resolvedUserId || input.authUid,
        inviteSentAt: existing?.inviteSentAt ?? "",
        updatedAt: now,
        updatedByEmail: email,
      },
      input.idToken,
    ).catch(() => {});
  }

  return {
    ok: true,
    userId: resolvedUserId || existing?.legacyUserId || input.authUid,
    email,
    role,
    displayName:
      existing?.issuerProfile?.name?.trim() ||
      input.displayName ||
      email,
  };
}
