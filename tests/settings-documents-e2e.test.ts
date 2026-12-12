import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeJwtExpiryMs,
  getSessionFirebaseIdToken,
  isValidSameOriginRequest,
  type ServerSession,
} from "../lib/auth-session";
import {
  FirestorePermissionError,
  FirestoreUnauthenticatedError,
  SYSTEM_PROFILE_DOC_ID,
  buildProfileWrites,
  decodeProfileToUserRow,
  encodeFirestoreFields,
  isPropagatedFirestoreError,
  loadFirestoreSignature,
  saveFirestoreSignature,
} from "../lib/firestore-records";
import { getDb, storageHandler } from "../db";
import { appUsers, auditLogs, documentRevisions, documents } from "../db/schema";
import { eq } from "../db/query";
import { runWithFirestoreToken } from "../lib/firestore-context";
import { defaultCompanySettings, defaultDocumentSettings } from "../lib/settings";
import { emptyDirectory } from "../lib/business-directory";

function makeFakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.signature`;
}

type StoredFirestoreDoc = {
  name: string;
  fields: Record<string, Record<string, unknown>>;
  updateTime: string;
};

function createInMemoryFirestoreMock(options?: {
  forceStatus?: number;
  conflictOnce?: boolean;
}) {
  const docs = new Map<string, StoredFirestoreDoc>();
  let tick = 1;
  let conflicted = false;

  const nextTime = () => `2026-12-10T10:00:${String(tick++).padStart(2, "0")}.000Z`;

  const extractDocPath = (fullName: string): string => {
    const marker = "/documents/";
    const idx = fullName.indexOf(marker);
    if (idx === -1) throw new Error(`Invalid resource name: ${fullName}`);
    return fullName.slice(idx + marker.length);
  };

  const strVal = (fields: Record<string, Record<string, unknown>>, k: string): string =>
    typeof fields[k]?.stringValue === "string" ? (fields[k].stringValue as string) : "";

  const assertRulesForWrite = (
    docPath: string,
    incomingFields: Record<string, Record<string, unknown>>,
    existing: StoredFirestoreDoc | undefined,
  ): { ok: true } | { ok: false; status: number; message: string } => {
    const parts = docPath.split("/");
    const col = parts[0];
    const id = parts[1];

    if (col === "studio_documents" && existing) {
      for (const immutable of ["id", "createdAt", "createdById", "createdByEmail"]) {
        if (strVal(incomingFields, immutable) !== strVal(existing.fields, immutable)) {
          return { ok: false, status: 403, message: `PERMISSION_DENIED: immutable field ${immutable}` };
        }
      }
    }

    if ((col === "studio_revisions" || col === "studio_audit_logs") && existing) {
      return { ok: false, status: 403, message: `PERMISSION_DENIED: ${col} is append-only` };
    }

    if (col === "studio_profiles" && parts.length === 2) {
      const scope = strVal(incomingFields, "scope");
      const email = strVal(incomingFields, "email");
      if (id === SYSTEM_PROFILE_DOC_ID) {
        if (scope !== "SYSTEM" || !email) {
          return { ok: false, status: 403, message: "PERMISSION_DENIED: invalid system_shared profile" };
        }
        if (existing && strVal(existing.fields, "scope") !== scope) {
          return { ok: false, status: 403, message: "PERMISSION_DENIED: system_shared scope immutable" };
        }
      } else {
        if (scope !== "USER" || email !== id) {
          return { ok: false, status: 403, message: "PERMISSION_DENIED: user profile email mismatch" };
        }
        if (existing && strVal(existing.fields, "email") !== email) {
          return { ok: false, status: 403, message: "PERMISSION_DENIED: user profile email immutable" };
        }
      }
    }

    return { ok: true };
  };

  const seedDoc = (docPath: string, plainFields: Record<string, unknown>) => {
    const name = `projects/test-proj/databases/test-db/documents/${docPath}`;
    docs.set(docPath, {
      name,
      fields: encodeFirestoreFields(plainFields) as unknown as Record<string, Record<string, unknown>>,
      updateTime: nextTime(),
    });
  };

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (!url.startsWith("https://firestore.googleapis.com/v1/")) {
      throw new Error(`Unexpected external fetch in unit test: ${url}`);
    }

    if (options?.forceStatus) {
      return new Response(
        JSON.stringify({ error: { code: options.forceStatus, message: "Forced test error" } }),
        { status: options.forceStatus, headers: { "Content-Type": "application/json" } },
      );
    }

    const method = (init?.method ?? "GET").toUpperCase();

    if (method === "POST" && url.endsWith(":commit")) {
      if (options?.conflictOnce && !conflicted) {
        conflicted = true;
        return new Response(JSON.stringify({ error: { status: "FAILED_PRECONDITION" } }), {
          status: 412,
          headers: { "Content-Type": "application/json" },
        });
      }
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        writes?: Array<{
          update?: { name: string; fields: Record<string, Record<string, unknown>> };
          delete?: string;
          currentDocument?: { exists?: boolean; updateTime?: string };
        }>;
      };
      const writes = body.writes ?? [];
      for (const write of writes) {
        if (write.update) {
          const docPath = extractDocPath(write.update.name);
          const existing = docs.get(docPath);
          if (write.currentDocument?.exists === false && existing) {
            return new Response(JSON.stringify({ error: { status: "ALREADY_EXISTS" } }), {
              status: 409,
              headers: { "Content-Type": "application/json" },
            });
          }
          if (
            write.currentDocument?.updateTime &&
            (!existing || existing.updateTime !== write.currentDocument.updateTime)
          ) {
            return new Response(JSON.stringify({ error: { status: "FAILED_PRECONDITION" } }), {
              status: 412,
              headers: { "Content-Type": "application/json" },
            });
          }
          const ruleCheck = assertRulesForWrite(docPath, write.update.fields, existing);
          if (!ruleCheck.ok) {
            return new Response(JSON.stringify({ error: { message: ruleCheck.message } }), {
              status: ruleCheck.status,
              headers: { "Content-Type": "application/json" },
            });
          }
        }
      }
      for (const write of writes) {
        if (write.update) {
          const docPath = extractDocPath(write.update.name);
          docs.set(docPath, {
            name: write.update.name,
            fields: write.update.fields,
            updateTime: nextTime(),
          });
        } else if (write.delete) {
          const docPath = extractDocPath(write.delete);
          docs.delete(docPath);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (method === "POST" && url.endsWith(":runQuery")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        structuredQuery?: { from?: Array<{ collectionId?: string }> };
      };
      const collectionId = body.structuredQuery?.from?.[0]?.collectionId ?? "";
      const marker = "/documents";
      const idx = url.indexOf(marker);
      const suffix = url.slice(idx + marker.length).replace(/:runQuery$/, "");
      const parentPath = suffix.replace(/^\/+/, "");
      const prefix = parentPath ? `${parentPath}/${collectionId}/` : `${collectionId}/`;
      const results: Array<{ document: StoredFirestoreDoc }> = [];
      for (const [path, doc] of docs.entries()) {
        if (path.startsWith(prefix) && !path.slice(prefix.length).includes("/")) {
          results.push({ document: doc });
        }
      }
      return new Response(JSON.stringify(results.length ? results : [{ readTime: nextTime() }]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (method === "GET") {
      const marker = "/documents/";
      const idx = url.indexOf(marker);
      const rawPath = url.slice(idx + marker.length).split("?")[0];
      const docPath = rawPath
        .split("/")
        .map((s) => decodeURIComponent(s))
        .join("/");
      const found = docs.get(docPath);
      if (!found) {
        return new Response(JSON.stringify({ error: { status: "NOT_FOUND" } }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(found), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response("Not Found", { status: 404 });
  };

  return { docs, seedDoc, mockFetch };
}

test("isValidSameOriginRequest accepts paired ais-dev/ais-pre preview origins and rejects untrusted origins", () => {
  const prevAppUrl = process.env.APP_URL;
  const prevPublicOrigin = process.env.OPTIMA_PUBLIC_ORIGIN;
  process.env.APP_URL = "https://ais-dev-abc123-999.asia-east1.run.app";
  delete process.env.OPTIMA_PUBLIC_ORIGIN;

  try {
    const devReq = new Request("http://localhost:3000/api/settings", {
      method: "POST",
      headers: {
        origin: "https://ais-dev-abc123-999.asia-east1.run.app",
        "sec-fetch-site": "cross-site",
      },
    });
    assert.equal(isValidSameOriginRequest(devReq), true);

    const preReq = new Request("http://localhost:3000/api/settings", {
      method: "POST",
      headers: {
        origin: "https://ais-pre-abc123-999.asia-east1.run.app",
        "sec-fetch-site": "cross-site",
      },
    });
    assert.equal(isValidSameOriginRequest(preReq), true);

    const sameOriginReq = new Request("http://localhost:3000/api/documents", {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        "sec-fetch-site": "same-origin",
      },
    });
    assert.equal(isValidSameOriginRequest(sameOriginReq), true);

    const evilReq = new Request("http://localhost:3000/api/settings", {
      method: "POST",
      headers: {
        origin: "https://evil.example.com",
        "sec-fetch-site": "cross-site",
      },
    });
    assert.equal(isValidSameOriginRequest(evilReq), false);

    const otherAppletReq = new Request("http://localhost:3000/api/settings", {
      method: "POST",
      headers: {
        origin: "https://ais-pre-different-999.asia-east1.run.app",
        "sec-fetch-site": "cross-site",
      },
    });
    assert.equal(isValidSameOriginRequest(otherAppletReq), false);
  } finally {
    if (prevAppUrl !== undefined) process.env.APP_URL = prevAppUrl;
    else delete process.env.APP_URL;
    if (prevPublicOrigin !== undefined) process.env.OPTIMA_PUBLIC_ORIGIN = prevPublicOrigin;
  }
});

test("decodeJwtExpiryMs and getSessionFirebaseIdToken reject expired JWTs even without stored expiry metadata", async () => {
  const pastSec = Math.floor(Date.now() / 1000) - 300;
  const futureSec = Math.floor(Date.now() / 1000) + 1800;
  const expiredJwt = makeFakeJwt({ email: "thanajirath@optima-training.com", exp: pastSec });
  const freshJwt = makeFakeJwt({ email: "thanajirath@optima-training.com", exp: futureSec });

  assert.equal(decodeJwtExpiryMs(expiredJwt), pastSec * 1000);
  assert.equal(decodeJwtExpiryMs(freshJwt), futureSec * 1000);

  const expiredSession: ServerSession = {
    id: "a".repeat(64),
    userId: "uid-1",
    authUid: "uid-1",
    email: "thanajirath@optima-training.com",
    displayName: "Admin",
    createdAt: Date.now() - 3600_000,
    expiresAt: Date.now() + 3600_000,
    firebaseIdToken: expiredJwt,
  };
  assert.equal(await getSessionFirebaseIdToken(expiredSession), undefined);

  const validSession: ServerSession = {
    ...expiredSession,
    firebaseIdToken: freshJwt,
  };
  assert.equal(await getSessionFirebaseIdToken(validSession), freshJwt);
});

test("buildProfileWrites preserves stored email on studio_profiles/system_shared across environment mismatches", async () => {
  const existingSystemRaw = {
    fields: encodeFirestoreFields({
      email: "thanajirath@optima-training.com",
      scope: "SYSTEM",
      data: JSON.stringify({ role: "ADMIN", active: true, companySettings: defaultCompanySettings }),
      partCount: 0,
      updatedAt: "2026-12-10T01:00:00.000Z",
    }),
  };

  const decoded = await decodeProfileToUserRow(existingSystemRaw, "bootstrap-admin@example.invalid");
  assert.ok(decoded);
  assert.equal(decoded.row.email, "bootstrap-admin@example.invalid");
  assert.equal(decoded.storedEmail, "thanajirath@optima-training.com");

  const writes = buildProfileWrites(
    {
      ...decoded.row,
      companySettings: { ...defaultCompanySettings, nameEn: "OPTIMA Updated Co., Ltd." },
      updatedAt: "2026-12-10T02:00:00.000Z",
    },
    "bootstrap-admin@example.invalid",
    decoded.partCount,
    decoded.storedEmail,
  );
  assert.equal(writes.length, 1);
  const emailField = writes[0].update?.fields.email;
  const scopeField = writes[0].update?.fields.scope;
  assert.equal(emailField && "stringValue" in emailField ? emailField.stringValue : undefined, "thanajirath@optima-training.com");
  assert.equal(scopeField && "stringValue" in scopeField ? scopeField.stringValue : undefined, "SYSTEM");
});

test("End-to-end Settings, Profile, Directory, Signatures, and Document lifecycle persists cleanly via Cloud Firestore store", async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), "optima-e2e-"));
  const origFetch = globalThis.fetch;
  const prevLocal = process.env.OPTIMA_LOCAL_STORE;
  const prevTrust = process.env.OPTIMA_TRUST_OAI_HEADERS;
  const prevRuntime = process.env.OPTIMA_RUNTIME;
  const prevBucket = process.env.OPTIMA_GCS_BUCKET;

  process.env.OPTIMA_LOCAL_STORE = tmpDir;
  delete process.env.OPTIMA_TRUST_OAI_HEADERS;
  delete process.env.OPTIMA_RUNTIME;
  delete process.env.OPTIMA_GCS_BUCKET;

  const mock = createInMemoryFirestoreMock();
  mock.seedDoc("studio_meta/store", {
    format: "OPTIMA_FIRESTORE_V1",
    revision: 8,
    commitId: "seed-commit",
    committedAt: Date.now() - 10_000,
    verified: true,
    recoveryId: "",
    recoveryOwner: "",
    recoveryEmail: "",
    recoveryStartedAt: "",
  });
  mock.seedDoc("studio_profiles/system_shared", {
    email: "thanajirath@optima-training.com",
    scope: "SYSTEM",
    data: JSON.stringify({ role: "ADMIN", active: true, companySettings: defaultCompanySettings }),
    partCount: 0,
    updatedAt: "2026-12-10T01:00:00.000Z",
  });

  globalThis.fetch = mock.mockFetch;

  const adminToken = makeFakeJwt({
    email: "thanajirath@optima-training.com",
    exp: Math.floor(Date.now() / 1000) + 3600,
  });

  try {
    const companySaveRes = await storageHandler(async (_req: Request) => {
      void _req;
      const db = getDb();
      const sysKey = "bootstrap-admin@example.invalid";
      const [old] = await db.select().from(appUsers).where(eq(appUsers.email, sysKey)).limit(1);
      const updatedCompany = { ...defaultCompanySettings, nameEn: "OPTIMA Training (E2E Verified)" };
      const now = new Date().toISOString();
      await db.batch([
        db
          .insert(appUsers)
          .values({
            email: sysKey,
            role: old?.role ?? "ADMIN",
            active: old?.active ?? true,
            updatedAt: now,
            companySettings: updatedCompany,
          })
          .onConflictDoUpdate({
            target: appUsers.email,
            set: { companySettings: updatedCompany, updatedAt: now },
          }),
        db.insert(auditLogs).values({
          id: crypto.randomUUID(),
          action: "COMPANY_SETTINGS_UPDATED",
          actorId: "uid-admin",
          actorEmail: "thanajirath@optima-training.com",
          details: "Updated company defaults",
          createdAt: now,
        }),
      ]);
      return Response.json({ ok: true });
    })(
      new Request("http://localhost:3000/api/settings", {
        method: "POST",
        headers: { "x-firebase-id-token": adminToken },
      }),
    );
    assert.equal(companySaveRes.status, 200);
    const savedSystemDoc = mock.docs.get("studio_profiles/system_shared");
    assert.ok(savedSystemDoc);
    assert.equal(savedSystemDoc.fields.email.stringValue, "thanajirath@optima-training.com");
    assert.match(String(savedSystemDoc.fields.data.stringValue), /OPTIMA Training \(E2E Verified\)/);

    const personalSaveRes = await storageHandler(async (_req: Request) => {
      void _req;
      const db = getDb();
      const email = "thanajirath@optima-training.com";
      const now = new Date().toISOString();
      const defaults = { ...defaultDocumentSettings, lang: "en" as const, currency: "THB" as const };
      const issuerProfile = { name: "Thanajirath", position: "Managing Director", phone: "081-234-5678" };
      await db.batch([
        db
          .insert(appUsers)
          .values({
            email,
            role: "ADMIN",
            active: true,
            updatedAt: now,
            documentDefaults: defaults,
            issuerProfile,
          })
          .onConflictDoUpdate({
            target: appUsers.email,
            set: { documentDefaults: defaults, issuerProfile, updatedAt: now },
          }),
      ]);
      return Response.json({ ok: true });
    })(
      new Request("http://localhost:3000/api/profile", {
        method: "POST",
        headers: { "x-firebase-id-token": adminToken },
      }),
    );
    assert.equal(personalSaveRes.status, 200);
    const savedUserProfile = mock.docs.get("studio_profiles/thanajirath@optima-training.com");
    assert.ok(savedUserProfile);
    assert.equal(savedUserProfile.fields.scope.stringValue, "USER");
    assert.match(String(savedUserProfile.fields.data.stringValue), /Managing Director/);

    const dirSaveRes = await storageHandler(async (_req: Request) => {
      void _req;
      const db = getDb();
      const sysKey = "bootstrap-admin@example.invalid";
      const [old] = await db.select().from(appUsers).where(eq(appUsers.email, sysKey)).limit(1);
      const current = old?.businessDirectory ?? emptyDirectory();
      const nextDir = {
        ...current,
        revision: current.revision + 1,
        customers: [
          {
            id: "cust-1",
            company: "Acme Corp Thailand",
            taxId: "0105559999999",
            branch: "Head Office",
            address: "Bangkok",
            contacts: [
              {
                id: "contact-1",
                name: "Khun Somchai",
                email: "somchai@acme.co.th",
                phone: "02-111-2222",
              },
            ],
            active: true,
          },
        ],
      };
      const now = new Date().toISOString();
      await db.batch([
        db
          .insert(appUsers)
          .values({
            email: sysKey,
            role: old?.role ?? "ADMIN",
            active: old?.active ?? true,
            updatedAt: now,
            businessDirectory: nextDir,
          })
          .onConflictDoUpdate({
            target: appUsers.email,
            set: { businessDirectory: nextDir, updatedAt: now },
          }),
      ]);
      return Response.json({ ok: true });
    })(
      new Request("http://localhost:3000/api/directory", {
        method: "POST",
        headers: { "x-firebase-id-token": adminToken },
      }),
    );
    assert.equal(dirSaveRes.status, 200);
    assert.match(String(mock.docs.get("studio_profiles/system_shared")?.fields.data.stringValue), /Acme Corp Thailand/);

    const sigId = crypto.randomUUID();
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    await runWithFirestoreToken(adminToken, async () => {
      await saveFirestoreSignature(sigId, fakePng, "image/png", "thanajirath@optima-training.com");
      const loaded = await loadFirestoreSignature(sigId);
      assert.ok(loaded);
      assert.equal(loaded.contentType, "image/png");
      assert.deepEqual(loaded.data, fakePng);
    });

    const docId = crypto.randomUUID();
    const createdAt = "2026-12-10T02:00:00.000Z";
    const createDocRes = await storageHandler(async (_req: Request) => {
      void _req;
      const db = getDb();
      const payload = JSON.stringify({ id: docId, documentNo: "QT-2612-001", revision: 1 });
      await db.batch([
        db.insert(documents).values({
          id: docId,
          revision: 1,
          documentNo: "QT-2612-001",
          documentType: "QUOTATION",
          clientCompany: "Acme Corp Thailand",
          issueDate: "2026-12-10",
          currency: "THB",
          totalMinor: 1070000,
          status: "DRAFT",
          payload,
          createdById: "uid-admin",
          createdByEmail: "thanajirath@optima-training.com",
          updatedById: "uid-admin",
          updatedByEmail: "thanajirath@optima-training.com",
          createdAt,
          updatedAt: createdAt,
        }),
        db.insert(auditLogs).values({
          id: crypto.randomUUID(),
          documentId: docId,
          documentNo: "QT-2612-001",
          action: "CREATED",
          actorId: "uid-admin",
          actorEmail: "thanajirath@optima-training.com",
          details: "สร้างเอกสาร สถานะ DRAFT",
          createdAt,
        }),
      ]);
      return Response.json({ id: docId, revision: 1 });
    })(
      new Request("http://localhost:3000/api/documents", {
        method: "POST",
        headers: { "x-firebase-id-token": adminToken },
      }),
    );
    assert.equal(createDocRes.status, 200);
    assert.ok(mock.docs.get(`studio_documents/${docId}`));

    const updateDocRes = await storageHandler(async (_req: Request) => {
      void _req;
      const db = getDb();
      const [existing] = await db.select().from(documents).where(eq(documents.id, docId)).limit(1);
      assert.ok(existing);
      const updatedAt = "2026-12-10T02:05:00.000Z";
      const nextPayload = JSON.stringify({ id: docId, documentNo: "QT-2612-001", revision: 2 });
      await db.batch([
        db.insert(documentRevisions).values({
          id: crypto.randomUUID(),
          documentId: docId,
          revision: existing.revision,
          payload: existing.payload,
          documentNo: existing.documentNo,
          status: existing.status,
          createdAt: updatedAt,
          actorEmail: "thanajirath@optima-training.com",
        }),
        db
          .insert(documents)
          .values({
            ...existing,
            revision: 2,
            status: "ISSUED",
            payload: nextPayload,
            updatedAt,
          })
          .onConflictDoUpdate({
            target: documents.id,
            set: {
              revision: 2,
              status: "ISSUED",
              payload: nextPayload,
              updatedAt,
            },
          }),
      ]);
      return Response.json({ id: docId, revision: 2 });
    })(
      new Request("http://localhost:3000/api/documents", {
        method: "POST",
        headers: { "x-firebase-id-token": adminToken },
      }),
    );
    assert.equal(updateDocRes.status, 200);
    const updatedDoc = mock.docs.get(`studio_documents/${docId}`);
    assert.ok(updatedDoc);
    assert.equal(updatedDoc.fields.revision.integerValue, "2");
    assert.equal(updatedDoc.fields.status.stringValue, "ISSUED");
    assert.equal(updatedDoc.fields.createdAt.stringValue, createdAt);
    const revDocs = Array.from(mock.docs.keys()).filter((k) => k.startsWith("studio_revisions/"));
    assert.equal(revDocs.length, 1);
  } finally {
    globalThis.fetch = origFetch;
    rmSync(tmpDir, { recursive: true, force: true });
    if (prevLocal !== undefined) process.env.OPTIMA_LOCAL_STORE = prevLocal;
    else delete process.env.OPTIMA_LOCAL_STORE;
    if (prevTrust !== undefined) process.env.OPTIMA_TRUST_OAI_HEADERS = prevTrust;
    if (prevRuntime !== undefined) process.env.OPTIMA_RUNTIME = prevRuntime;
    if (prevBucket !== undefined) process.env.OPTIMA_GCS_BUCKET = prevBucket;
  }
});

test("storageHandler surfaces Firestore 401 as HTTP 401 (retryable) and 403 as HTTP 403 (never masked as 503)", async () => {
  const origFetch = globalThis.fetch;
  const prevTrust = process.env.OPTIMA_TRUST_OAI_HEADERS;
  const prevRuntime = process.env.OPTIMA_RUNTIME;
  const prevBucket = process.env.OPTIMA_GCS_BUCKET;
  delete process.env.OPTIMA_TRUST_OAI_HEADERS;
  delete process.env.OPTIMA_RUNTIME;
  delete process.env.OPTIMA_GCS_BUCKET;

  assert.equal(isPropagatedFirestoreError(new FirestoreUnauthenticatedError("401")), true);
  assert.equal(isPropagatedFirestoreError(new FirestorePermissionError("403")), true);
  assert.equal(isPropagatedFirestoreError(new Error("generic")), false);

  const token = makeFakeJwt({
    email: "thanajirath@optima-training.com",
    exp: Math.floor(Date.now() / 1000) + 3600,
  });

  try {
    globalThis.fetch = createInMemoryFirestoreMock({ forceStatus: 401 }).mockFetch;
    const res401 = await storageHandler(async (_req: Request) => {
      void _req;
      await getDb().select().from(documents).limit(1);
      return Response.json({ ok: true });
    })(
      new Request("http://localhost:3000/api/documents", {
        headers: { "x-firebase-id-token": token },
      }),
    );
    assert.equal(res401.status, 401);
    const body401 = (await res401.json()) as { code?: string };
    assert.equal(body401.code, "FIRESTORE_AUTH_EXPIRED");

    globalThis.fetch = createInMemoryFirestoreMock({ forceStatus: 403 }).mockFetch;
    const res403 = await storageHandler(async (_req: Request) => {
      void _req;
      await getDb().select().from(documents).limit(1);
      return Response.json({ ok: true });
    })(
      new Request("http://localhost:3000/api/documents", {
        headers: { "x-firebase-id-token": token },
      }),
    );
    assert.equal(res403.status, 403);
    const body403 = (await res403.json()) as { code?: string };
    assert.equal(body403.code, "FIRESTORE_PERMISSION_DENIED");
  } finally {
    globalThis.fetch = origFetch;
    if (prevTrust !== undefined) process.env.OPTIMA_TRUST_OAI_HEADERS = prevTrust;
    if (prevRuntime !== undefined) process.env.OPTIMA_RUNTIME = prevRuntime;
    if (prevBucket !== undefined) process.env.OPTIMA_GCS_BUCKET = prevBucket;
  }
});
