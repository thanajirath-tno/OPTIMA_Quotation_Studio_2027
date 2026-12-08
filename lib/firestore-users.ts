import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  getAdminAccessToken,
  getAuthProviderConfig,
  isUsingTestAuthProvider,
  normalizeEmailAddress,
} from "./auth-provider";

export interface FirestoreAppUser {
  email: string;
  role: "ADMIN" | "USER";
  active: boolean;
  authProviderUid: string;
  legacyUserId: string;
  inviteSentAt: string;
  updatedAt: string;
  updatedByEmail: string;
}

export interface FirestoreSetupTokenRecord {
  tokenHash: string;
  email: string;
  createdByEmail: string;
  createdAt: string;
  expiresAt: string;
  usedAt: string;
}

interface FirestoreRestConfig {
  projectId: string;
  databaseId: string;
}

let cachedConfig: FirestoreRestConfig | null | undefined;

function getFirestoreRestConfig(): FirestoreRestConfig | null {
  if (process.env.OPTIMA_TRUST_OAI_HEADERS === "1" || isUsingTestAuthProvider()) return null;
  if (cachedConfig !== undefined) return cachedConfig;

  const envProjectId = (process.env.OPTIMA_AUTH_PROJECT_ID ?? "").trim();
  const envDatabaseId = (process.env.OPTIMA_FIRESTORE_DATABASE_ID ?? "").trim();

  let fileProjectId = "";
  let fileDatabaseId = "";
  try {
    const raw = readFileSync(join(process.cwd(), "firebase-applet-config.json"), "utf8");
    const parsed = JSON.parse(raw) as {
      projectId?: unknown;
      firestoreDatabaseId?: unknown;
    };
    if (typeof parsed.projectId === "string") fileProjectId = parsed.projectId.trim();
    if (typeof parsed.firestoreDatabaseId === "string") {
      fileDatabaseId = parsed.firestoreDatabaseId.trim();
    }
  } catch {
    // Ignore missing config file in isolated tests.
  }

  const projectId = envProjectId || fileProjectId;
  const databaseId = envDatabaseId || fileDatabaseId || "(default)";
  if (!projectId || projectId === "remixed-project-id") {
    cachedConfig = null;
    return null;
  }

  cachedConfig = { projectId, databaseId };
  return cachedConfig;
}

function documentsBaseUrl(cfg: FirestoreRestConfig): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(cfg.databaseId)}/documents`;
}

export function isFirestoreUsersConfigured(): boolean {
  return getFirestoreRestConfig() !== null;
}

export function extractFirebaseIdTokenFromRequest(request?: Request): string | undefined {
  if (!request) return undefined;
  const raw = request.headers.get("x-firebase-id-token")?.trim();
  if (!raw || raw.length > 8192) return undefined;
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(raw)) return undefined;
  return raw;
}

async function resolveBearerToken(idToken?: string): Promise<string | null> {
  if (idToken && idToken.trim()) return idToken.trim();
  // Only use IAM admin token when an explicit project service account is configured;
  // Starter Tier Cloud Run metadata tokens belong to the host project and get 403 on user Firestore.
  if (getAuthProviderConfig().serviceAccountJson) {
    const adminToken = await getAdminAccessToken();
    return adminToken || null;
  }
  return null;
}

type FirestoreValue =
  | { stringValue: string }
  | { booleanValue: boolean }
  | { nullValue: null };

interface FirestoreDocumentPayload {
  name?: string;
  fields?: Record<string, FirestoreValue | undefined>;
}

function readStringField(
  fields: Record<string, FirestoreValue | undefined> | undefined,
  key: string,
): string {
  const val = fields?.[key];
  return val && "stringValue" in val && typeof val.stringValue === "string"
    ? val.stringValue
    : "";
}

function readBoolField(
  fields: Record<string, FirestoreValue | undefined> | undefined,
  key: string,
  fallback = false,
): boolean {
  const val = fields?.[key];
  return val && "booleanValue" in val && typeof val.booleanValue === "boolean"
    ? val.booleanValue
    : fallback;
}

function parseAppUserDoc(doc: FirestoreDocumentPayload): FirestoreAppUser | null {
  const fields = doc.fields;
  if (!fields) return null;
  const email = normalizeEmailAddress(readStringField(fields, "email"));
  if (!email) return null;
  const rawRole = readStringField(fields, "role");
  const role: "ADMIN" | "USER" = rawRole === "ADMIN" ? "ADMIN" : "USER";
  return {
    email,
    role,
    active: readBoolField(fields, "active", false),
    authProviderUid: readStringField(fields, "authProviderUid"),
    legacyUserId: readStringField(fields, "legacyUserId"),
    inviteSentAt: readStringField(fields, "inviteSentAt"),
    updatedAt: readStringField(fields, "updatedAt") || new Date().toISOString(),
    updatedByEmail: readStringField(fields, "updatedByEmail"),
  };
}

function encodeAppUserDoc(record: FirestoreAppUser): { fields: Record<string, FirestoreValue> } {
  return {
    fields: {
      email: { stringValue: normalizeEmailAddress(record.email).slice(0, 254) },
      role: { stringValue: record.role === "ADMIN" ? "ADMIN" : "USER" },
      active: { booleanValue: Boolean(record.active) },
      authProviderUid: { stringValue: (record.authProviderUid ?? "").slice(0, 128) },
      legacyUserId: { stringValue: (record.legacyUserId ?? "").slice(0, 128) },
      inviteSentAt: { stringValue: (record.inviteSentAt ?? "").slice(0, 64) },
      updatedAt: {
        stringValue: (record.updatedAt || new Date().toISOString()).slice(0, 64),
      },
      updatedByEmail: {
        stringValue: normalizeEmailAddress(record.updatedByEmail ?? "").slice(0, 254),
      },
    },
  };
}

export async function listFirestoreUsersWithStatus(
  idToken?: string,
): Promise<{ ok: true; users: FirestoreAppUser[] } | { ok: false; error: string }> {
  const cfg = getFirestoreRestConfig();
  if (!cfg) return { ok: false, error: "FIRESTORE_NOT_CONFIGURED" };
  const bearer = await resolveBearerToken(idToken);
  if (!bearer) return { ok: false, error: "FIRESTORE_AUTH_MISSING" };

  try {
    const url = `${documentsBaseUrl(cfg)}/app_users?pageSize=500`;
    const res = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${bearer}` },
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      console.error("Firestore app_users list failed:", res.status, text.slice(0, 300));
      return { ok: false, error: `FIRESTORE_READ_${res.status}` };
    }
    const data = (await res.json()) as { documents?: FirestoreDocumentPayload[] };
    const docs = Array.isArray(data.documents) ? data.documents : [];
    const parsed: FirestoreAppUser[] = [];
    for (const doc of docs) {
      const user = parseAppUserDoc(doc);
      if (user) parsed.push(user);
    }
    return { ok: true, users: parsed };
  } catch (error) {
    console.error("Firestore app_users list error:", error);
    return { ok: false, error: "FIRESTORE_NETWORK_ERROR" };
  }
}

export async function listFirestoreUsers(
  idToken?: string,
): Promise<FirestoreAppUser[] | null> {
  const result = await listFirestoreUsersWithStatus(idToken);
  return result.ok ? result.users : null;
}

export async function getFirestoreUser(
  email: string,
  idToken?: string,
): Promise<FirestoreAppUser | null> {
  const cfg = getFirestoreRestConfig();
  if (!cfg) return null;
  const bearer = await resolveBearerToken(idToken);
  if (!bearer) return null;

  const normalized = normalizeEmailAddress(email);
  if (!normalized) return null;

  try {
    const url = `${documentsBaseUrl(cfg)}/app_users/${encodeURIComponent(normalized)}`;
    const res = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${bearer}` },
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    if (res.status === 404 || !res.ok) return null;
    const doc = (await res.json()) as FirestoreDocumentPayload;
    return parseAppUserDoc(doc);
  } catch {
    return null;
  }
}

export async function upsertFirestoreUser(
  record: FirestoreAppUser,
  idToken?: string,
): Promise<{ ok: boolean; error?: string }> {
  const cfg = getFirestoreRestConfig();
  if (!cfg) return { ok: false, error: "FIRESTORE_NOT_CONFIGURED" };
  const bearer = await resolveBearerToken(idToken);
  if (!bearer) return { ok: false, error: "FIRESTORE_AUTH_MISSING" };

  const normalized = normalizeEmailAddress(record.email);
  if (!normalized) return { ok: false, error: "INVALID_EMAIL" };

  try {
    const url = `${documentsBaseUrl(cfg)}/app_users/${encodeURIComponent(normalized)}`;
    const res = await fetch(url, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify(encodeAppUserDoc({ ...record, email: normalized })),
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      console.error("Firestore app_users upsert failed:", res.status, text.slice(0, 300));
      return { ok: false, error: `FIRESTORE_WRITE_${res.status}` };
    }
    return { ok: true };
  } catch (error) {
    console.error("Firestore app_users upsert error:", error);
    return { ok: false, error: "FIRESTORE_NETWORK_ERROR" };
  }
}

export async function recordFirestoreSetupToken(
  record: FirestoreSetupTokenRecord,
  idToken?: string,
): Promise<boolean> {
  const cfg = getFirestoreRestConfig();
  if (!cfg) return false;
  const bearer = await resolveBearerToken(idToken);
  if (!bearer) return false;
  if (!/^[a-f0-9]{64}$/.test(record.tokenHash)) return false;

  try {
    const url = `${documentsBaseUrl(cfg)}/password_setup_tokens/${encodeURIComponent(record.tokenHash)}`;
    const res = await fetch(url, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify({
        fields: {
          tokenHash: { stringValue: record.tokenHash },
          email: { stringValue: normalizeEmailAddress(record.email).slice(0, 254) },
          createdByEmail: {
            stringValue: normalizeEmailAddress(record.createdByEmail).slice(0, 254),
          },
          createdAt: { stringValue: record.createdAt.slice(0, 64) },
          expiresAt: { stringValue: record.expiresAt.slice(0, 64) },
          usedAt: { stringValue: record.usedAt.slice(0, 64) },
        },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
