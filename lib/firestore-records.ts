import { createHash, randomUUID } from "node:crypto";
import { getAdminAccessToken, getAuthProviderConfig, normalizeEmailAddress } from "./auth-provider";
import {
  getActiveFirestoreToken,
  getFirestoreStoreConfig,
  type FirestoreStoreConfig,
} from "./firestore-context";
import type {
  AuditRow,
  DocumentRow,
  RevisionRow,
  SequenceRow,
  UserRow,
} from "../db/schema";
import type { WhtStored } from "./withholding";

export const FIRESTORE_CHUNK_CHARS = 600_000;
export const SYSTEM_PROFILE_DOC_ID = "system_shared";
export const STUDIO_META_COLLECTION = "studio_meta";
export const STUDIO_META_DOC_ID = "store";

export type StudioRecoveryState = {
  id: string;
  owner: string;
  email: string;
  startedAt: string;
};

export interface StudioMetaRecord {
  format: "OPTIMA_FIRESTORE_V1";
  revision: number;
  commitId: string;
  committedAt: number;
  verified: boolean;
  recovery?: StudioRecoveryState;
  updateTime?: string;
}

type FirestorePrimitiveValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { nullValue: null };

export interface FirestoreRawDoc {
  name?: string;
  fields?: Record<string, FirestorePrimitiveValue | undefined>;
  updateTime?: string;
}

export interface FirestoreCommitWrite {
  update?: {
    name: string;
    fields: Record<string, FirestorePrimitiveValue>;
  };
  delete?: string;
  currentDocument?: { exists?: boolean; updateTime?: string };
}

export class FirestoreConflictError extends Error {
  constructor(message = "Firestore optimistic concurrency conflict") {
    super(message);
    this.name = "FirestoreConflictError";
  }
}

export class FirestoreAuthRequiredError extends Error {
  constructor(message = "Cloud Firestore authentication token is required") {
    super(message);
    this.name = "FirestoreAuthRequiredError";
  }
}

export class FirestoreUnauthenticatedError extends Error {
  constructor(message = "Cloud Firestore authentication expired (401)") {
    super(message);
    this.name = "FirestoreUnauthenticatedError";
  }
}

export class FirestorePermissionError extends Error {
  constructor(message = "Cloud Firestore permission denied (403)") {
    super(message);
    this.name = "FirestorePermissionError";
  }
}

export function isPropagatedFirestoreError(error: unknown): boolean {
  return (
    error instanceof FirestoreAuthRequiredError ||
    error instanceof FirestoreUnauthenticatedError ||
    error instanceof FirestorePermissionError ||
    error instanceof FirestoreConflictError
  );
}

export function encodeSequenceDocId(key: string): string {
  const hash = createHash("sha256").update(key).digest("hex").slice(0, 32);
  return `seq_${hash}`;
}

export function splitPayloadChunks(text: string, maxChars = FIRESTORE_CHUNK_CHARS): string[] {
  if (!text) return [];
  const chunks: string[] = [];
  for (let offset = 0; offset < text.length; offset += maxChars) {
    chunks.push(text.slice(offset, offset + maxChars));
  }
  return chunks;
}

export function encodeFirestoreValue(value: unknown): FirestorePrimitiveValue {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return { integerValue: "0" };
    return Number.isSafeInteger(value)
      ? { integerValue: String(value) }
      : { doubleValue: value };
  }
  return { stringValue: String(value) };
}

export function encodeFirestoreFields(
  record: Record<string, unknown>,
): Record<string, FirestorePrimitiveValue> {
  const fields: Record<string, FirestorePrimitiveValue> = {};
  for (const [key, value] of Object.entries(record)) {
    fields[key] = encodeFirestoreValue(value);
  }
  return fields;
}

export function decodeString(
  fields: Record<string, FirestorePrimitiveValue | undefined> | undefined,
  key: string,
  fallback = "",
): string {
  const v = fields?.[key];
  return v && "stringValue" in v && typeof v.stringValue === "string" ? v.stringValue : fallback;
}

export function decodeNumber(
  fields: Record<string, FirestorePrimitiveValue | undefined> | undefined,
  key: string,
  fallback = 0,
): number {
  const v = fields?.[key];
  if (!v) return fallback;
  if ("integerValue" in v) {
    const n = Number(v.integerValue);
    return Number.isFinite(n) ? n : fallback;
  }
  if ("doubleValue" in v && typeof v.doubleValue === "number" && Number.isFinite(v.doubleValue)) {
    return v.doubleValue;
  }
  return fallback;
}

export function decodeBoolean(
  fields: Record<string, FirestorePrimitiveValue | undefined> | undefined,
  key: string,
  fallback = false,
): boolean {
  const v = fields?.[key];
  return v && "booleanValue" in v && typeof v.booleanValue === "boolean"
    ? v.booleanValue
    : fallback;
}

function docResourceName(cfg: FirestoreStoreConfig, docPath: string): string {
  return `projects/${cfg.projectId}/databases/${cfg.databaseId}/documents/${docPath}`;
}

function documentsApiBase(cfg: FirestoreStoreConfig): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(cfg.databaseId)}/documents`;
}

function encodePathSegments(path: string): string {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

async function resolveBearerToken(overrideToken?: string): Promise<string> {
  const candidate = overrideToken?.trim() || getActiveFirestoreToken()?.trim();
  if (candidate) return candidate;
  if (getAuthProviderConfig().serviceAccountJson) {
    const adminToken = await getAdminAccessToken();
    if (adminToken) return adminToken;
  }
  throw new FirestoreAuthRequiredError();
}

export function decodeJwtEmail(token: string | undefined): string {
  if (!token) return "";
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return "";
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as {
      email?: unknown;
    };
    return typeof claims.email === "string" ? normalizeEmailAddress(claims.email) : "";
  } catch {
    return "";
  }
}

function requireConfig(): FirestoreStoreConfig {
  const cfg = getFirestoreStoreConfig();
  if (!cfg) {
    throw new Error("Cloud Firestore record store is not configured");
  }
  return cfg;
}

export async function fsGetDoc(
  docPath: string,
  overrideToken?: string,
): Promise<FirestoreRawDoc | null> {
  const cfg = requireConfig();
  const bearer = await resolveBearerToken(overrideToken);
  const url = `${documentsApiBase(cfg)}/${encodePathSegments(docPath)}`;
  const res = await fetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${bearer}` },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    if (res.status === 401) {
      throw new FirestoreUnauthenticatedError(`Firestore GET ${docPath} unauthorized (401): ${text.slice(0, 200)}`);
    }
    if (res.status === 403) {
      throw new FirestorePermissionError(`Firestore GET ${docPath} forbidden (403): ${text.slice(0, 200)}`);
    }
    throw new Error(`Firestore GET ${docPath} failed (${res.status}): ${text.slice(0, 200)}`);
  }
  return (await res.json()) as FirestoreRawDoc;
}

export async function fsListCollection(
  collectionPath: string,
  overrideToken?: string,
  maxDocs = 20_000,
): Promise<FirestoreRawDoc[]> {
  const cfg = requireConfig();
  const bearer = await resolveBearerToken(overrideToken);

  const segments = collectionPath.split("/").filter(Boolean);
  const collectionId = segments.at(-1);
  const parentPath = segments.slice(0, -1).join("/");

  if (collectionId) {
    const queryUrl = parentPath
      ? `${documentsApiBase(cfg)}/${encodePathSegments(parentPath)}:runQuery`
      : `${documentsApiBase(cfg)}:runQuery`;
    const queryRes = await fetch(queryUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          limit: maxDocs,
        },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });

    if (queryRes.ok) {
      const rows = (await queryRes.json()) as Array<{ document?: FirestoreRawDoc }>;
      const docs: FirestoreRawDoc[] = [];
      if (Array.isArray(rows)) {
        for (const row of rows) {
          if (row?.document) docs.push(row.document);
        }
      }
      return docs;
    }

    if (queryRes.status === 404) return [];
    if (queryRes.status === 401) {
      const text = await queryRes.text().catch(() => "");
      throw new FirestoreUnauthenticatedError(
        `Firestore QUERY ${collectionPath} unauthorized (401): ${text.slice(0, 200)}`,
      );
    }
    if (queryRes.status === 403) {
      const text = await queryRes.text().catch(() => "");
      throw new FirestorePermissionError(
        `Firestore QUERY ${collectionPath} forbidden (403): ${text.slice(0, 200)}`,
      );
    }
  }

  const encodedPath = encodePathSegments(collectionPath);
  const out: FirestoreRawDoc[] = [];
  let pageToken = "";

  while (out.length < maxDocs) {
    const remaining = Math.min(300, maxDocs - out.length);
    const params = new URLSearchParams({ pageSize: String(remaining) });
    if (pageToken) params.set("pageToken", pageToken);
    const url = `${documentsApiBase(cfg)}/${encodedPath}?${params.toString()}`;
    const res = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${bearer}` },
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 404) return out;
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      if (res.status === 401) {
        throw new FirestoreUnauthenticatedError(
          `Firestore LIST ${collectionPath} unauthorized (401): ${text.slice(0, 200)}`,
        );
      }
      if (res.status === 403) {
        throw new FirestorePermissionError(
          `Firestore LIST ${collectionPath} forbidden (403): ${text.slice(0, 200)}`,
        );
      }
      throw new Error(
        `Firestore LIST ${collectionPath} failed (${res.status}): ${text.slice(0, 200)}`,
      );
    }
    const body = (await res.json()) as {
      documents?: FirestoreRawDoc[];
      nextPageToken?: string;
    };
    if (Array.isArray(body.documents)) {
      out.push(...body.documents);
    }
    if (!body.nextPageToken) break;
    pageToken = body.nextPageToken;
  }

  return out;
}

export async function fsCommit(
  writes: FirestoreCommitWrite[],
  overrideToken?: string,
): Promise<void> {
  if (!writes.length) return;
  const cfg = requireConfig();
  const bearer = await resolveBearerToken(overrideToken);
  const url = `${documentsApiBase(cfg)}:commit`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${bearer}`,
    },
    body: JSON.stringify({ writes }),
    cache: "no-store",
    signal: AbortSignal.timeout(25_000),
  });
  if (res.status === 409 || res.status === 412) {
    const text = await res.text().catch(() => "");
    console.warn("OPTIMA_FIRESTORE_COMMIT_CONFLICT", res.status, text.slice(0, 180));
    throw new FirestoreConflictError(`Firestore commit conflict (${res.status})`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    if (res.status === 401) {
      throw new FirestoreUnauthenticatedError(`Firestore commit unauthorized (401): ${text.slice(0, 240)}`);
    }
    if (res.status === 403) {
      console.error("OPTIMA_FIRESTORE_COMMIT_FORBIDDEN", text.slice(0, 300));
      throw new FirestorePermissionError(`Firestore commit forbidden (403): ${text.slice(0, 240)}`);
    }
    if (/FAILED_PRECONDITION|ALREADY_EXISTS|ABORTED/i.test(text)) {
      console.warn("OPTIMA_FIRESTORE_COMMIT_PRECONDITION", res.status, text.slice(0, 180));
      throw new FirestoreConflictError(`Firestore commit precondition failed: ${text.slice(0, 180)}`);
    }
    throw new Error(`Firestore commit failed (${res.status}): ${text.slice(0, 240)}`);
  }
}

export function buildSetWrite(
  docPath: string,
  fields: Record<string, unknown>,
  precondition?: { exists?: boolean; updateTime?: string },
): FirestoreCommitWrite {
  const cfg = requireConfig();
  return {
    update: {
      name: docResourceName(cfg, docPath),
      fields: encodeFirestoreFields(fields),
    },
    ...(precondition ? { currentDocument: precondition } : {}),
  };
}

export function buildDeleteWrite(docPath: string): FirestoreCommitWrite {
  const cfg = requireConfig();
  return {
    delete: docResourceName(cfg, docPath),
  };
}

export function decodeStudioMeta(raw: FirestoreRawDoc | null): StudioMetaRecord {
  if (!raw?.fields) {
    return {
      format: "OPTIMA_FIRESTORE_V1",
      revision: 0,
      commitId: "",
      committedAt: 0,
      verified: true,
    };
  }
  const f = raw.fields;
  const recoveryId = decodeString(f, "recoveryId");
  return {
    format: "OPTIMA_FIRESTORE_V1",
    revision: decodeNumber(f, "revision", 0),
    commitId: decodeString(f, "commitId"),
    committedAt: decodeNumber(f, "committedAt", 0),
    verified: decodeBoolean(f, "verified", true),
    ...(recoveryId
      ? {
          recovery: {
            id: recoveryId,
            owner: decodeString(f, "recoveryOwner"),
            email: decodeString(f, "recoveryEmail"),
            startedAt: decodeString(f, "recoveryStartedAt"),
          },
        }
      : {}),
    updateTime: raw.updateTime,
  };
}

export function encodeStudioMeta(meta: StudioMetaRecord): Record<string, unknown> {
  return {
    format: "OPTIMA_FIRESTORE_V1",
    revision: meta.revision,
    commitId: meta.commitId.slice(0, 128),
    committedAt: meta.committedAt,
    verified: Boolean(meta.verified),
    recoveryId: (meta.recovery?.id ?? "").slice(0, 128),
    recoveryOwner: (meta.recovery?.owner ?? "").slice(0, 128),
    recoveryEmail: (meta.recovery?.email ?? "").slice(0, 254),
    recoveryStartedAt: (meta.recovery?.startedAt ?? "").slice(0, 64),
  };
}

export function decodeDocumentRow(raw: FirestoreRawDoc): DocumentRow | null {
  const f = raw.fields;
  if (!f) return null;
  const id = decodeString(f, "id");
  if (!id) return null;
  return {
    id,
    documentNo: decodeString(f, "documentNo"),
    documentType: decodeString(f, "documentType", "QUOTATION"),
    clientCompany: decodeString(f, "clientCompany"),
    issueDate: decodeString(f, "issueDate"),
    currency: decodeString(f, "currency", "THB"),
    totalMinor: decodeNumber(f, "totalMinor", 0),
    status: decodeString(f, "status", "DRAFT"),
    revision: decodeNumber(f, "revision", 1),
    payload: decodeString(f, "payload", "{}"),
    createdById: decodeString(f, "createdById"),
    createdByEmail: decodeString(f, "createdByEmail"),
    updatedById: decodeString(f, "updatedById"),
    updatedByEmail: decodeString(f, "updatedByEmail"),
    createdAt: decodeString(f, "createdAt"),
    updatedAt: decodeString(f, "updatedAt"),
  };
}

export function encodeDocumentRow(row: DocumentRow): Record<string, unknown> {
  return {
    id: String(row.id).slice(0, 128),
    documentNo: String(row.documentNo).slice(0, 100),
    documentType: String(row.documentType),
    clientCompany: String(row.clientCompany ?? "").slice(0, 500),
    issueDate: String(row.issueDate ?? "").slice(0, 32),
    currency: String(row.currency ?? "THB"),
    totalMinor: Number(row.totalMinor) || 0,
    status: String(row.status ?? "DRAFT"),
    revision: Math.max(1, Number(row.revision) || 1),
    payload: String(row.payload ?? "{}").slice(0, 550_000),
    createdById: String(row.createdById ?? "").slice(0, 128),
    createdByEmail: String(row.createdByEmail ?? "").slice(0, 254),
    updatedById: String(row.updatedById ?? "").slice(0, 128),
    updatedByEmail: String(row.updatedByEmail ?? "").slice(0, 254),
    createdAt: String(row.createdAt ?? "").slice(0, 64),
    updatedAt: String(row.updatedAt ?? "").slice(0, 64),
  };
}

export function decodeRevisionRow(raw: FirestoreRawDoc): RevisionRow | null {
  const f = raw.fields;
  if (!f) return null;
  const id = decodeString(f, "id");
  if (!id) return null;
  return {
    id,
    documentId: decodeString(f, "documentId"),
    revision: decodeNumber(f, "revision", 1),
    payload: decodeString(f, "payload", "{}"),
    documentNo: decodeString(f, "documentNo"),
    status: decodeString(f, "status", "DRAFT"),
    createdAt: decodeString(f, "createdAt"),
    actorEmail: decodeString(f, "actorEmail"),
  };
}

export function encodeRevisionRow(row: RevisionRow): Record<string, unknown> {
  return {
    id: String(row.id).slice(0, 128),
    documentId: String(row.documentId).slice(0, 128),
    revision: Math.max(1, Number(row.revision) || 1),
    payload: String(row.payload ?? "{}").slice(0, 550_000),
    documentNo: String(row.documentNo ?? "").slice(0, 100),
    status: String(row.status ?? "DRAFT"),
    createdAt: String(row.createdAt ?? "").slice(0, 64),
    actorEmail: String(row.actorEmail ?? "").slice(0, 254),
  };
}

export function decodeAuditRow(raw: FirestoreRawDoc): AuditRow | null {
  const f = raw.fields;
  if (!f) return null;
  const id = decodeString(f, "id");
  if (!id) return null;
  const documentId = decodeString(f, "documentId");
  const documentNo = decodeString(f, "documentNo");
  return {
    id,
    documentId: documentId || null,
    documentNo: documentNo || null,
    action: decodeString(f, "action"),
    actorId: decodeString(f, "actorId"),
    actorEmail: decodeString(f, "actorEmail"),
    details: decodeString(f, "details"),
    createdAt: decodeString(f, "createdAt"),
  };
}

export function encodeAuditRow(row: AuditRow): Record<string, unknown> {
  return {
    id: String(row.id).slice(0, 128),
    documentId: row.documentId ? String(row.documentId).slice(0, 128) : "",
    documentNo: row.documentNo ? String(row.documentNo).slice(0, 100) : "",
    action: String(row.action ?? "EVENT").slice(0, 100),
    actorId: String(row.actorId ?? "").slice(0, 128),
    actorEmail: String(row.actorEmail ?? "").slice(0, 254),
    details: String(row.details ?? "").slice(0, 50_000),
    createdAt: String(row.createdAt ?? "").slice(0, 64),
  };
}

export function decodeSequenceRow(raw: FirestoreRawDoc): SequenceRow | null {
  const f = raw.fields;
  if (!f) return null;
  const key = decodeString(f, "key");
  if (!key) return null;
  return {
    key,
    lastNumber: decodeNumber(f, "lastNumber", 0),
    updatedAt: decodeString(f, "updatedAt"),
  };
}

export function encodeSequenceRow(row: SequenceRow): Record<string, unknown> {
  return {
    key: String(row.key).slice(0, 100),
    lastNumber: Math.max(0, Number(row.lastNumber) || 0),
    updatedAt: String(row.updatedAt ?? "").slice(0, 64),
  };
}

async function loadJoinedParts(
  parentDocPath: string,
  expectedPartCount: number,
  overrideToken?: string,
): Promise<string> {
  if (expectedPartCount <= 0) return "";
  const rawParts = await fsListCollection(`${parentDocPath}/parts`, overrideToken, 32);
  const parts = rawParts
    .map((doc) => ({
      index: decodeNumber(doc.fields, "index", -1),
      data: decodeString(doc.fields, "data"),
    }))
    .filter((p) => p.index >= 0)
    .sort((a, b) => a.index - b.index);
  if (parts.length < expectedPartCount) {
    throw new Error(`Incomplete cloud payload parts for ${parentDocPath}`);
  }
  return parts.slice(0, expectedPartCount).map((p) => p.data).join("");
}

export async function decodeWithholdingRow(
  raw: FirestoreRawDoc,
  overrideToken?: string,
): Promise<WhtStored | null> {
  const f = raw.fields;
  if (!f) return null;
  const id = decodeString(f, "id");
  if (!id) return null;
  const partCount = decodeNumber(f, "partCount", 0);
  const payload =
    partCount > 0
      ? await loadJoinedParts(`studio_withholding/${id}`, partCount, overrideToken)
      : decodeString(f, "payload", "{}");
  return {
    id,
    revision: decodeNumber(f, "revision", 1),
    payload,
    createdBy: decodeString(f, "createdBy"),
    createdAt: decodeString(f, "createdAt"),
    updatedAt: decodeString(f, "updatedAt"),
  };
}

export function buildWithholdingWrites(
  row: WhtStored,
  previousPartCount = 0,
): FirestoreCommitWrite[] {
  const payloadStr = String(row.payload ?? "{}");
  const payloadBytes = Buffer.byteLength(payloadStr, "utf8");
  const writes: FirestoreCommitWrite[] = [];

  if (payloadStr.length <= FIRESTORE_CHUNK_CHARS) {
    writes.push(
      buildSetWrite(`studio_withholding/${row.id}`, {
        id: String(row.id).slice(0, 128),
        revision: Math.max(1, Number(row.revision) || 1),
        payload: payloadStr,
        partCount: 0,
        payloadBytes,
        createdBy: String(row.createdBy ?? "").slice(0, 254),
        createdAt: String(row.createdAt ?? "").slice(0, 64),
        updatedAt: String(row.updatedAt ?? "").slice(0, 64),
      }),
    );
    for (let i = 0; i < previousPartCount; i++) {
      writes.push(buildDeleteWrite(`studio_withholding/${row.id}/parts/${i}`));
    }
    return writes;
  }

  const chunks = splitPayloadChunks(payloadStr, FIRESTORE_CHUNK_CHARS);
  writes.push(
    buildSetWrite(`studio_withholding/${row.id}`, {
      id: String(row.id).slice(0, 128),
      revision: Math.max(1, Number(row.revision) || 1),
      payload: "",
      partCount: chunks.length,
      payloadBytes,
      createdBy: String(row.createdBy ?? "").slice(0, 254),
      createdAt: String(row.createdAt ?? "").slice(0, 64),
      updatedAt: String(row.updatedAt ?? "").slice(0, 64),
    }),
  );
  chunks.forEach((chunk, index) => {
    writes.push(
      buildSetWrite(`studio_withholding/${row.id}/parts/${index}`, {
        index,
        data: chunk,
      }),
    );
  });
  for (let i = chunks.length; i < previousPartCount; i++) {
    writes.push(buildDeleteWrite(`studio_withholding/${row.id}/parts/${i}`));
  }
  return writes;
}

interface StoredProfileData {
  legacyUserId?: string;
  authProviderUid?: string;
  authLinkedAt?: string;
  identityConflict?: UserRow["identityConflict"];
  inviteSentAt?: string;
  issuerProfile?: UserRow["issuerProfile"];
  documentDefaults?: UserRow["documentDefaults"];
  companySettings?: UserRow["companySettings"];
  businessDirectory?: UserRow["businessDirectory"];
  role?: string;
  active?: boolean;
}

export function profileDocIdForEmail(email: string, systemEmail: string): string {
  const normalized = normalizeEmailAddress(email);
  return normalized === normalizeEmailAddress(systemEmail)
    ? SYSTEM_PROFILE_DOC_ID
    : normalized;
}

export async function decodeProfileToUserRow(
  raw: FirestoreRawDoc,
  systemEmail: string,
  overrideToken?: string,
): Promise<{ row: UserRow; partCount: number; storedEmail: string } | null> {
  const f = raw.fields;
  if (!f) return null;
  const scope = decodeString(f, "scope");
  const emailField = normalizeEmailAddress(decodeString(f, "email"));
  if (!emailField) return null;
  const profileId = scope === "SYSTEM" ? SYSTEM_PROFILE_DOC_ID : emailField;
  const partCount = decodeNumber(f, "partCount", 0);
  const rawJson =
    partCount > 0
      ? await loadJoinedParts(`studio_profiles/${profileId}`, partCount, overrideToken)
      : decodeString(f, "data", "{}");
  let parsed: StoredProfileData = {};
  try {
    const val = JSON.parse(rawJson);
    if (val && typeof val === "object" && !Array.isArray(val)) {
      parsed = val as StoredProfileData;
    }
  } catch {
    // Keep empty defaults if JSON is empty.
  }
  const email = scope === "SYSTEM" ? normalizeEmailAddress(systemEmail) : emailField;
  const updatedAt = decodeString(f, "updatedAt") || new Date().toISOString();
  const row: UserRow = {
    email,
    role: parsed.role === "ADMIN" || scope === "SYSTEM" ? "ADMIN" : "USER",
    active: parsed.active ?? true,
    updatedAt,
    ...(parsed.legacyUserId ? { legacyUserId: parsed.legacyUserId } : {}),
    ...(parsed.authProviderUid ? { authProviderUid: parsed.authProviderUid } : {}),
    ...(parsed.authLinkedAt ? { authLinkedAt: parsed.authLinkedAt } : {}),
    ...(parsed.identityConflict !== undefined
      ? { identityConflict: parsed.identityConflict }
      : {}),
    ...(parsed.inviteSentAt ? { inviteSentAt: parsed.inviteSentAt } : {}),
    ...(parsed.issuerProfile ? { issuerProfile: parsed.issuerProfile } : {}),
    ...(parsed.documentDefaults ? { documentDefaults: parsed.documentDefaults } : {}),
    ...(parsed.companySettings ? { companySettings: parsed.companySettings } : {}),
    ...(parsed.businessDirectory ? { businessDirectory: parsed.businessDirectory } : {}),
  };
  return { row, partCount, storedEmail: emailField };
}

export function buildProfileWrites(
  row: UserRow,
  systemEmail: string,
  previousPartCount = 0,
  existingEmail?: string,
): FirestoreCommitWrite[] {
  const normalized = normalizeEmailAddress(row.email);
  const isSystem = normalized === normalizeEmailAddress(systemEmail);
  const profileId = isSystem ? SYSTEM_PROFILE_DOC_ID : normalized;
  const scope = isSystem ? "SYSTEM" : "USER";
  const persistedEmail =
    isSystem && existingEmail && normalizeEmailAddress(existingEmail)
      ? normalizeEmailAddress(existingEmail)
      : normalized;

  const dataObj: StoredProfileData = {
    role: row.role,
    active: row.active,
    ...(row.legacyUserId ? { legacyUserId: row.legacyUserId } : {}),
    ...(row.authProviderUid ? { authProviderUid: row.authProviderUid } : {}),
    ...(row.authLinkedAt ? { authLinkedAt: row.authLinkedAt } : {}),
    ...(row.identityConflict !== undefined ? { identityConflict: row.identityConflict } : {}),
    ...(row.inviteSentAt ? { inviteSentAt: row.inviteSentAt } : {}),
    ...(row.issuerProfile ? { issuerProfile: row.issuerProfile } : {}),
    ...(row.documentDefaults ? { documentDefaults: row.documentDefaults } : {}),
    ...(row.companySettings ? { companySettings: row.companySettings } : {}),
    ...(row.businessDirectory ? { businessDirectory: row.businessDirectory } : {}),
  };
  const serialized = JSON.stringify(dataObj);
  const updatedAt = String(row.updatedAt || new Date().toISOString()).slice(0, 64);
  const writes: FirestoreCommitWrite[] = [];

  if (serialized.length <= FIRESTORE_CHUNK_CHARS) {
    writes.push(
      buildSetWrite(`studio_profiles/${profileId}`, {
        email: persistedEmail.slice(0, 254),
        scope,
        data: serialized,
        partCount: 0,
        updatedAt,
      }),
    );
    for (let i = 0; i < previousPartCount; i++) {
      writes.push(buildDeleteWrite(`studio_profiles/${profileId}/parts/${i}`));
    }
    return writes;
  }

  const chunks = splitPayloadChunks(serialized, FIRESTORE_CHUNK_CHARS);
  writes.push(
    buildSetWrite(`studio_profiles/${profileId}`, {
      email: persistedEmail.slice(0, 254),
      scope,
      data: "",
      partCount: chunks.length,
      updatedAt,
    }),
  );
  chunks.forEach((chunk, index) => {
    writes.push(
      buildSetWrite(`studio_profiles/${profileId}/parts/${index}`, {
        index,
        data: chunk,
      }),
    );
  });
  for (let i = chunks.length; i < previousPartCount; i++) {
    writes.push(buildDeleteWrite(`studio_profiles/${profileId}/parts/${i}`));
  }
  return writes;
}

export async function saveFirestoreSignature(
  key: string,
  bytes: Uint8Array,
  contentType: string,
  uploadedBy: string,
  overrideToken?: string,
): Promise<void> {
  if (!/^[0-9a-f-]{36}$/.test(key)) throw new Error("Invalid signature key");
  const base64 = Buffer.from(bytes).toString("base64");
  const chunks = splitPayloadChunks(base64, FIRESTORE_CHUNK_CHARS);
  if (!chunks.length) throw new Error("Signature payload is empty");
  const now = new Date().toISOString();
  const writes: FirestoreCommitWrite[] = [
    buildSetWrite(`studio_signatures/${key}`, {
      id: key,
      contentType,
      byteLength: bytes.byteLength,
      partCount: chunks.length,
      uploadedBy: uploadedBy.slice(0, 128),
      createdAt: now,
    }),
    ...chunks.map((chunk, index) =>
      buildSetWrite(`studio_signatures/${key}/parts/${index}`, {
        index,
        data: chunk,
      }),
    ),
  ];
  await fsCommit(writes, overrideToken);
}

export async function loadFirestoreSignature(
  key: string,
  overrideToken?: string,
): Promise<{ data: Buffer; contentType: string; etag: string } | null> {
  if (!/^[0-9a-f-]{36}$/.test(key)) return null;
  const meta = await fsGetDoc(`studio_signatures/${key}`, overrideToken);
  if (!meta?.fields) return null;
  const contentType = decodeString(meta.fields, "contentType", "image/png");
  const partCount = decodeNumber(meta.fields, "partCount", 0);
  if (partCount < 1) return null;
  const base64 = await loadJoinedParts(`studio_signatures/${key}`, partCount, overrideToken);
  return {
    data: Buffer.from(base64, "base64"),
    contentType,
    etag: meta.updateTime || randomUUID(),
  };
}

export async function saveFirestoreViewAudit(
  event: AuditRow,
  overrideToken?: string,
): Promise<void> {
  await fsCommit(
    [buildSetWrite(`studio_view_audits/${event.id}`, encodeAuditRow(event))],
    overrideToken,
  );
}

export async function listFirestoreViewAudits(
  limit = 1000,
  overrideToken?: string,
): Promise<{ events: AuditRow[]; truncated: boolean }> {
  const docs = await fsListCollection("studio_view_audits", overrideToken, limit + 1);
  const truncated = docs.length > limit;
  const events: AuditRow[] = [];
  for (const doc of docs.slice(0, limit)) {
    const parsed = decodeAuditRow(doc);
    if (parsed) events.push(parsed);
  }
  return { events, truncated };
}

export async function deleteFirestoreViewAudits(
  ids: string[],
  overrideToken?: string,
): Promise<void> {
  if (!ids.length) return;
  const writes = ids.map((id) => buildDeleteWrite(`studio_view_audits/${id}`));
  for (let i = 0; i < writes.length; i += 400) {
    await fsCommit(writes.slice(i, i + 400), overrideToken);
  }
}
