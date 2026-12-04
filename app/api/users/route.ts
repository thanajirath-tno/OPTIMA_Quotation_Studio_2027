import { storageHandler, getDb } from "../../../db";
import { asc } from "../../../db/query";
import { appUsers, auditLogs } from "../../../db/schema";
import {
  bootstrapAdminEmail,
  normalizedEmail,
  requireApiAdmin,
} from "../../../lib/authorization";
import {
  isAllowedCorporateEmail,
  isPasswordAuthConfigured,
} from "../../../lib/auth-provider";
import { revokeAllSessionsForEmail } from "../../../lib/auth-session";
import { readJsonObject, requestInputResponse } from "../../../lib/request-input";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

async function handleGET(request: Request) {
  const auth = await requireApiAdmin(request);
  if (!auth.ok) return auth.response;

  const users = await getDb().select().from(appUsers).orderBy(asc(appUsers.email));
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
    { users: list, providerConfigured: isPasswordAuthConfigured() },
    { headers: NO_STORE },
  );
}

async function handlePOST(request: Request) {
  const auth = await requireApiAdmin(request);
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
    (email === normalizedEmail(user.email) && (!input.active || role !== "ADMIN"))
  ) {
    return Response.json(
      { error: "Cannot remove your own administrator access" },
      { status: 400, headers: NO_STORE },
    );
  }

  const db = getDb();
  const allUsers = await db.select().from(appUsers);
  const existing = allUsers.find((entry) => entry.email === email);

  // Never allow disabling or demoting the last active ADMIN in the system.
  const activeAdmins = new Set<string>();
  if (bootstrapAdmin) activeAdmins.add(bootstrapAdmin);
  for (const entry of allUsers) {
    if (entry.active && entry.role === "ADMIN") activeAdmins.add(entry.email);
  }
  const currentlyActiveAdmin = activeAdmins.has(email);
  const willStayActiveAdmin = input.active && role === "ADMIN";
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
    after: { role, active: input.active },
    changedAt: now,
  });

  await db.batch([
    db
      .insert(appUsers)
      .values({
        email,
        role,
        active: input.active,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: appUsers.email,
        set: {
          role,
          active: input.active,
          updatedAt: now,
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
  ]);

  if (!input.active) {
    await revokeAllSessionsForEmail(email, "ACCOUNT_DISABLED");
  }

  return Response.json({ email, role, active: input.active }, { headers: NO_STORE });
}

export const GET = storageHandler(handleGET);
export const POST = storageHandler(handlePOST);
