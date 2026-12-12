import test from "node:test";
import assert from "node:assert/strict";
import { createSign, generateKeyPairSync, type JsonWebKey } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tempStoreDir = mkdtempSync(join(tmpdir(), "optima-fs-auth-test-"));
process.env.OPTIMA_LOCAL_STORE = tempStoreDir;
process.env.OPTIMA_BOOTSTRAP_EMAIL = "thanajirath@optima-training.com";
process.env.OPTIMA_AUTH_SESSION_SECRET =
  "test-session-secret-0123456789abcdef0123456789abcdef";

const TEST_PROJECT_ID = "optima-test-project";
const TEST_DB_ID = "optima-test-db";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const publicJwk = {
  ...(publicKey.export({ format: "jwk" }) as JsonWebKey),
  kid: "test-key-1",
  kty: "RSA",
};

function mintSignedFirebaseToken(claims: {
  uid: string;
  email: string;
  emailVerified?: boolean;
  name?: string;
}): string {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(
    JSON.stringify({ alg: "RS256", typ: "JWT", kid: "test-key-1" }),
  ).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
      aud: TEST_PROJECT_ID,
      sub: claims.uid,
      user_id: claims.uid,
      email: claims.email,
      email_verified: claims.emailVerified ?? true,
      name: claims.name ?? claims.email,
      iat: now - 10,
      auth_time: now - 10,
      exp: now + 3600,
    }),
  ).toString("base64url");
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  const sig = signer.sign(privateKey).toString("base64url");
  return `${header}.${payload}.${sig}`;
}

type StoredFirestoreDoc = {
  name: string;
  fields: Record<string, unknown>;
  updateTime: string;
};

function createStrictFirestoreFetchMock() {
  const docs = new Map<string, StoredFirestoreDoc>();
  const requestLog: Array<{ method: string; url: string; hasBearer: boolean }> = [];
  const prefix = `projects/${TEST_PROJECT_ID}/databases/${TEST_DB_ID}/documents/`;
  const urlBase = `https://firestore.googleapis.com/v1/projects/${TEST_PROJECT_ID}/databases/${TEST_DB_ID}/documents`;
  let clock = 1;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    const authHeader = headers.get("authorization") ?? "";
    const hasBearer = authHeader.startsWith("Bearer ") && authHeader.slice(7).trim().length > 20;

    if (!url.startsWith(urlBase)) {
      throw new Error(`Unexpected external fetch in unit test: ${method} ${url}`);
    }
    requestLog.push({ method, url, hasBearer });

    if (!hasBearer) {
      return new Response(
        JSON.stringify({ error: { code: 401, message: "Missing Firestore Bearer token" } }),
        { status: 401, headers: { "Content-Type": "application/json" } },
      );
    }

    const rest = url.slice(urlBase.length);

    if (rest === ":commit" && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        writes?: Array<{
          update?: { name: string; fields: Record<string, unknown> };
          delete?: string;
          currentDocument?: { exists?: boolean; updateTime?: string };
        }>;
      };
      for (const write of body.writes ?? []) {
        if (write.update) {
          const relPath = write.update.name.slice(prefix.length);
          const existing = docs.get(relPath);
          if (write.currentDocument?.exists === false && existing) {
            return new Response(JSON.stringify({ error: { message: "ALREADY_EXISTS" } }), {
              status: 409,
            });
          }
          if (
            write.currentDocument?.updateTime &&
            existing &&
            existing.updateTime !== write.currentDocument.updateTime
          ) {
            return new Response(JSON.stringify({ error: { message: "FAILED_PRECONDITION" } }), {
              status: 412,
            });
          }
          docs.set(relPath, {
            name: write.update.name,
            fields: write.update.fields,
            updateTime: `2026-12-10T01:00:${String(clock++).padStart(2, "0")}Z`,
          });
        } else if (write.delete) {
          const relPath = write.delete.slice(prefix.length);
          docs.delete(relPath);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (rest.endsWith(":runQuery") && method === "POST") {
      const parentPrefix = rest === ":runQuery" ? "" : `${decodeURIComponent(rest.slice(1, -":runQuery".length))}/`;
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        structuredQuery?: { from?: Array<{ collectionId?: string }> };
      };
      const collectionId = body.structuredQuery?.from?.[0]?.collectionId ?? "";
      const targetPrefix = `${parentPrefix}${collectionId}/`;
      const matched: Array<{ document: StoredFirestoreDoc }> = [];
      for (const [path, doc] of docs.entries()) {
        if (path.startsWith(targetPrefix) && !path.slice(targetPrefix.length).includes("/")) {
          matched.push({ document: doc });
        }
      }
      return new Response(JSON.stringify(matched.length ? matched : [{}]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    const docPath = rest
      .replace(/^\//, "")
      .split("?")[0]
      .split("/")
      .map((s) => decodeURIComponent(s))
      .join("/");

    if (method === "GET") {
      const found = docs.get(docPath);
      if (!found) {
        return new Response(JSON.stringify({ error: { code: 404, message: "NOT_FOUND" } }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(found), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (method === "PATCH") {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        fields: Record<string, unknown>;
      };
      const stored: StoredFirestoreDoc = {
        name: `${prefix}${docPath}`,
        fields: body.fields,
        updateTime: `2026-12-10T01:00:${String(clock++).padStart(2, "0")}Z`,
      };
      docs.set(docPath, stored);
      return new Response(JSON.stringify(stored), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (method === "DELETE") {
      docs.delete(docPath);
      return new Response(JSON.stringify({}), { status: 200 });
    }

    return new Response(JSON.stringify({ error: { message: "Unsupported" } }), { status: 400 });
  };

  return { docs, requestLog, mockFetch };
}

test("Cloud Firestore auth, Google Sign-In, password reset, Super Admin setup, and persistence E2E", async (t) => {
  const originalFetch = globalThis.fetch;
  const fsMock = createStrictFirestoreFetchMock();
  globalThis.fetch = fsMock.mockFetch;

  const {
    setAuthProviderForTests,
    setVerifyIdTokenJwksForTests,
  } = await import("../lib/auth-provider");
  const {
    setFirestoreStoreConfigForTests,
    runWithFirestoreToken,
    isFirestoreRecordStoreEnabled,
  } = await import("../lib/firestore-context");
  const { setFirestoreUsersConfigForTests } = await import("../lib/firestore-users");
  const { readServerSessionFromCookie, getSessionFirebaseIdToken } = await import(
    "../lib/auth-session"
  );
  const { accessRole } = await import("../lib/authorization");
  const { getDb, storageHandler, storageReady } = await import("../db");
  const { documents } = await import("../db/schema");
  const { eq } = await import("../db/query");
  const { createPasswordSetupToken } = await import("../lib/password-setup-tokens");

  const loginRoute = await import("../app/api/auth/login/route");
  const googleRoute = await import("../app/api/auth/google/route");
  const forgotRoute = await import("../app/api/auth/forgot-password/route");
  const resetRoute = await import("../app/api/auth/reset-password/route");
  const superAdminSetupRoute = await import("../app/api/auth/super-admin-setup/route");

  const accounts = new Map<string, { uid: string; password: string }>();
  const resetEmailsSent: Array<{ email: string; continueUrl?: string }> = [];
  const validOobCodes = new Map<string, string>();
  let simulateEmailPasswordDisabled = false;

  setFirestoreStoreConfigForTests({ projectId: TEST_PROJECT_ID, databaseId: TEST_DB_ID });
  setFirestoreUsersConfigForTests({ projectId: TEST_PROJECT_ID, databaseId: TEST_DB_ID });
  setVerifyIdTokenJwksForTests({ projectId: TEST_PROJECT_ID, keys: [publicJwk] });

  setAuthProviderForTests({
    isConfigured: () => true,
    async signInWithPassword(email, password) {
      if (simulateEmailPasswordDisabled) {
        return { ok: false, code: "EMAIL_PASSWORD_DISABLED" };
      }
      const acct = accounts.get(email.toLowerCase());
      if (!acct || acct.password !== password) {
        return { ok: false, code: "INVALID_CREDENTIALS" };
      }
      return {
        ok: true,
        uid: acct.uid,
        email: email.toLowerCase(),
        emailVerified: true,
        displayName: email.toLowerCase(),
        idToken: mintSignedFirebaseToken({ uid: acct.uid, email: email.toLowerCase() }),
        refreshToken: `refresh-${acct.uid}`,
        expiresInSec: 3600,
      };
    },
    async sendPasswordResetLink(email, continueUrl) {
      resetEmailsSent.push({ email: email.toLowerCase(), continueUrl });
      return { ok: true };
    },
    async ensureUserAndSendInvite(email, continueUrl) {
      resetEmailsSent.push({ email: email.toLowerCase(), continueUrl });
      return { ok: true, created: false, mode: "reset_only" };
    },
    async verifyPasswordResetCode(oobCode) {
      const email = validOobCodes.get(oobCode);
      return email ? { ok: true, email } : { ok: false, code: "EXPIRED_OR_INVALID" };
    },
    async confirmPasswordReset(oobCode, newPassword) {
      const email = validOobCodes.get(oobCode);
      if (!email) return { ok: false, code: "EXPIRED_OR_INVALID" };
      validOobCodes.delete(oobCode);
      const existing = accounts.get(email);
      accounts.set(email, { uid: existing?.uid ?? `uid-${email}`, password: newPassword });
      return { ok: true, email };
    },
    async provisionOrSetUserPassword(email, newPassword, continueUrl, options) {
      const normalized = email.toLowerCase();
      if (accounts.has(normalized)) {
        if (options?.createOnly) {
          resetEmailsSent.push({ email: normalized, continueUrl });
          return { ok: false, code: "ACCOUNT_ALREADY_EXISTS_RESET_SENT" };
        }
        const existing = accounts.get(normalized)!;
        accounts.set(normalized, { uid: existing.uid, password: newPassword });
        return {
          ok: true,
          email: normalized,
          uid: existing.uid,
          created: false,
          idToken: mintSignedFirebaseToken({ uid: existing.uid, email: normalized }),
          refreshToken: `refresh-${existing.uid}`,
          expiresInSec: 3600,
        };
      }
      const uid = `uid-${normalized.split("@")[0]}-1`;
      accounts.set(normalized, { uid, password: newPassword });
      return {
        ok: true,
        email: normalized,
        uid,
        created: true,
        idToken: mintSignedFirebaseToken({ uid, email: normalized }),
        refreshToken: `refresh-${uid}`,
        expiresInSec: 3600,
      };
    },
  });

  t.after(() => {
    setAuthProviderForTests(null);
    setVerifyIdTokenJwksForTests(null);
    setFirestoreStoreConfigForTests(undefined);
    setFirestoreUsersConfigForTests(undefined);
    globalThis.fetch = originalFetch;
    rmSync(tempStoreDir, { recursive: true, force: true });
  });

  assert.equal(isFirestoreRecordStoreEnabled(), true);

  await t.test("1. Unauthenticated forgot-password returns HTTP 200 without hitting Firestore (no 503)", async () => {
    const reqCountBefore = fsMock.requestLog.length;
    const req = new Request("http://localhost:3000/api/auth/forgot-password", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({ email: "thanajirath@optima-training.com" }),
    });
    const res = await forgotRoute.POST(req);
    assert.equal(res.status, 200);
    assert.equal(fsMock.requestLog.length, reqCountBefore, "must not make unauthenticated Firestore calls");
    assert.equal(resetEmailsSent.length, 1);
    assert.equal(resetEmailsSent[0]?.email, "thanajirath@optima-training.com");
  });

  await t.test("2. Super Admin first-time setup creates account atomically, writes Firestore with token, and blocks overwrite", async () => {
    // Non-Super Admin email is blocked with 403
    const nonAdminRes = await superAdminSetupRoute.POST(
      new Request("http://localhost:3000/api/auth/super-admin-setup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          "x-forwarded-for": "10.0.0.10",
        },
        body: JSON.stringify({
          email: "staff@optima-training.com",
          newPassword: "StrongPassword123",
        }),
      }),
    );
    assert.equal(nonAdminRes.status, 403);

    // Weak password rejected with 400
    const weakRes = await superAdminSetupRoute.POST(
      new Request("http://localhost:3000/api/auth/super-admin-setup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          "x-forwarded-for": "10.0.0.11",
        },
        body: JSON.stringify({
          email: "thanajirath@optima-training.com",
          newPassword: "short",
        }),
      }),
    );
    assert.equal(weakRes.status, 400);

    // First-time Super Admin setup succeeds and commits to Firestore with Bearer token
    const setupRes = await superAdminSetupRoute.POST(
      new Request("http://localhost:3000/api/auth/super-admin-setup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          "x-forwarded-for": "10.0.0.12",
        },
        body: JSON.stringify({
          email: "thanajirath@optima-training.com",
          newPassword: "OptimaSuper2026!",
        }),
      }),
    );
    assert.equal(setupRes.status, 200);
    const setupJson = (await setupRes.json()) as { ok: boolean; user: { email: string; role: string } };
    assert.equal(setupJson.ok, true);
    assert.equal(setupJson.user.email, "thanajirath@optima-training.com");
    assert.equal(setupJson.user.role, "ADMIN");
    assert.ok(setupRes.headers.get("set-cookie")?.includes("optima_session="));
    assert.ok(fsMock.docs.has("app_users/thanajirath@optima-training.com"));
    assert.ok(fsMock.docs.has("studio_meta/store"));

    // Second attempt MUST NOT overwrite — must return 409 and send reset email
    const sentBefore = resetEmailsSent.length;
    const duplicateRes = await superAdminSetupRoute.POST(
      new Request("http://localhost:3000/api/auth/super-admin-setup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          "x-forwarded-for": "10.0.0.13",
        },
        body: JSON.stringify({
          email: "thanajirath@optima-training.com",
          newPassword: "AttackerPassword999",
        }),
      }),
    );
    assert.equal(duplicateRes.status, 409);
    const dupBody = (await duplicateRes.json()) as { code?: string };
    assert.equal(dupBody.code, "ACCOUNT_ALREADY_EXISTS_RESET_SENT");
    assert.equal(resetEmailsSent.length, sentBefore + 1);
    assert.equal(accounts.get("thanajirath@optima-training.com")?.password, "OptimaSuper2026!");
  });

  await t.test("3. Email/Password login binds Firestore token and Home SSR succeeds with runWithFirestoreToken", async () => {
    const loginRes = await loginRoute.POST(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          "x-forwarded-for": "10.0.0.20",
        },
        body: JSON.stringify({
          email: "thanajirath@optima-training.com",
          password: "OptimaSuper2026!",
        }),
      }),
    );
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get("set-cookie") ?? "";
    const rawCookie = setCookie.match(/optima_session=([^;]+)/)?.[1];
    assert.ok(rawCookie, "expected optima_session cookie");

    const lookup = await readServerSessionFromCookie(rawCookie);
    assert.equal(lookup.status, "active");
    if (lookup.status !== "active") throw new Error("Expected active session");

    const token = await getSessionFirebaseIdToken(lookup.session);
    assert.ok(token, "expected Firebase ID token in session");

    // Without runWithFirestoreToken, storageReady() must fail (proves our strict mock catches missing token binding)
    await assert.rejects(() => storageReady(), /authentication token is required/i);

    // With runWithFirestoreToken (exactly as app/page.tsx now does), startup checks succeed
    const [ready, role] = await runWithFirestoreToken(token, () =>
      Promise.all([storageReady(), accessRole({ email: lookup.session.email }, token)]),
    );
    assert.equal(ready, true);
    assert.equal(role, "ADMIN");

    // EMAIL_PASSWORD_DISABLED surfaces dedicated code
    simulateEmailPasswordDisabled = true;
    const disabledRes = await loginRoute.POST(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          "x-forwarded-for": "10.0.0.21",
        },
        body: JSON.stringify({
          email: "thanajirath@optima-training.com",
          password: "OptimaSuper2026!",
        }),
      }),
    );
    simulateEmailPasswordDisabled = false;
    assert.equal(disabledRes.status, 503);
    const disabledJson = (await disabledRes.json()) as { code?: string };
    assert.equal(disabledJson.code, "EMAIL_PASSWORD_DISABLED");
  });

  await t.test("4. Google Sign-In verifies RS256 token, enforces corporate domain, and binds Firestore token", async () => {
    // Personal Gmail account is rejected with 403 CORPORATE_DOMAIN_REQUIRED
    const personalToken = mintSignedFirebaseToken({
      uid: "google-personal-1",
      email: "someone@gmail.com",
      emailVerified: true,
    });
    const personalRes = await googleRoute.POST(
      new Request("http://localhost:3000/api/auth/google", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          "x-forwarded-for": "10.0.0.30",
        },
        body: JSON.stringify({ idToken: personalToken }),
      }),
    );
    assert.equal(personalRes.status, 403);
    assert.equal(((await personalRes.json()) as { code?: string }).code, "CORPORATE_DOMAIN_REQUIRED");

    // Unverified token is rejected with 401
    const unverifiedToken = mintSignedFirebaseToken({
      uid: "google-unverified-1",
      email: "thanajirath@optima-training.com",
      emailVerified: false,
    });
    const unverifiedRes = await googleRoute.POST(
      new Request("http://localhost:3000/api/auth/google", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          "x-forwarded-for": "10.0.0.31",
        },
        body: JSON.stringify({ idToken: unverifiedToken }),
      }),
    );
    assert.equal(unverifiedRes.status, 401);

    // Non-enrolled corporate employee is rejected with 403 NOT_ENROLLED
    const nonEnrolledToken = mintSignedFirebaseToken({
      uid: "google-unenrolled-1",
      email: "newcomer@optima-training.com",
      emailVerified: true,
    });
    const nonEnrolledRes = await googleRoute.POST(
      new Request("http://localhost:3000/api/auth/google", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          "x-forwarded-for": "10.0.0.32",
        },
        body: JSON.stringify({ idToken: nonEnrolledToken }),
      }),
    );
    assert.equal(nonEnrolledRes.status, 403);
    assert.equal(((await nonEnrolledRes.json()) as { code?: string }).code, "NOT_ENROLLED");

    // Super Admin Google Sign-In succeeds, binds Firestore token, and issues session cookie
    const superAdminGoogleToken = mintSignedFirebaseToken({
      uid: "google-superadmin-uid",
      email: "thanajirath@optima-training.com",
      emailVerified: true,
      name: "Thanajirath",
    });
    const googleRes = await googleRoute.POST(
      new Request("http://localhost:3000/api/auth/google", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          "x-forwarded-for": "10.0.0.33",
        },
        body: JSON.stringify({
          idToken: superAdminGoogleToken,
          refreshToken: "google-refresh-token-123",
        }),
      }),
    );
    assert.equal(googleRes.status, 200);
    const googleJson = (await googleRes.json()) as {
      ok: boolean;
      user: { email: string; role: string };
    };
    assert.equal(googleJson.ok, true);
    assert.equal(googleJson.user.email, "thanajirath@optima-training.com");
    assert.equal(googleJson.user.role, "ADMIN");
    assert.ok(googleRes.headers.get("set-cookie")?.includes("optima_session="));
  });

  await t.test("5. Unauthenticated reset-password (oobCode and setupToken) succeeds under Cloud Firestore", async () => {
    validOobCodes.set("oob-valid-123", "thanajirath@optima-training.com");

    const verifyRes = await resetRoute.POST(
      new Request("http://localhost:3000/api/auth/reset-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          "x-forwarded-for": "10.0.0.40",
        },
        body: JSON.stringify({ action: "verify", oobCode: "oob-valid-123" }),
      }),
    );
    assert.equal(verifyRes.status, 200);

    const confirmRes = await resetRoute.POST(
      new Request("http://localhost:3000/api/auth/reset-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          "x-forwarded-for": "10.0.0.41",
        },
        body: JSON.stringify({
          action: "confirm",
          oobCode: "oob-valid-123",
          newPassword: "ResetPassword2026!",
        }),
      }),
    );
    assert.equal(confirmRes.status, 200);
    assert.equal(accounts.get("thanajirath@optima-training.com")?.password, "ResetPassword2026!");

    // Setup token flow for newly invited staff also completes without 503
    const { token: staffSetupToken } = createPasswordSetupToken({
      email: "invited.staff@optima-training.com",
      role: "USER",
    });
    const staffVerifyRes = await resetRoute.POST(
      new Request("http://localhost:3000/api/auth/reset-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          "x-forwarded-for": "10.0.0.42",
        },
        body: JSON.stringify({ action: "verify", setupToken: staffSetupToken }),
      }),
    );
    assert.equal(staffVerifyRes.status, 200);

    const staffConfirmRes = await resetRoute.POST(
      new Request("http://localhost:3000/api/auth/reset-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          "x-forwarded-for": "10.0.0.43",
        },
        body: JSON.stringify({
          action: "confirm",
          setupToken: staffSetupToken,
          newPassword: "InvitedStaff2026!",
        }),
      }),
    );
    assert.equal(staffConfirmRes.status, 200);
    assert.equal(accounts.get("invited.staff@optima-training.com")?.password, "InvitedStaff2026!");
  });

  await t.test("6. Documents persist permanently in Cloud Firestore across fresh request contexts", async () => {
    const token = mintSignedFirebaseToken({
      uid: "google-superadmin-uid",
      email: "thanajirath@optima-training.com",
    });
    const docId = "doc-persist-test-1";
    const now = new Date().toISOString();

    const writeHandler = storageHandler(async () => {
      await getDb().insert(documents).values({
        id: docId,
        documentNo: "QT-2026-0001",
        documentType: "QUOTATION",
        clientCompany: "Acme Thailand Co., Ltd.",
        issueDate: "2026-12-10",
        currency: "THB",
        totalMinor: 1070000,
        status: "DRAFT",
        revision: 1,
        payload: JSON.stringify({ projectCode: "PRJ-01", clientPo: "", issuerName: "Thanajirath" }),
        createdById: "google-superadmin-uid",
        createdByEmail: "thanajirath@optima-training.com",
        updatedById: "google-superadmin-uid",
        updatedByEmail: "thanajirath@optima-training.com",
        createdAt: now,
        updatedAt: now,
      });
      return Response.json({ ok: true });
    });

    const writeRes = await runWithFirestoreToken(token, () => writeHandler());
    assert.equal(writeRes.status, 200);
    assert.ok(fsMock.docs.has(`studio_documents/${docId}`));

    // Read back in a completely fresh handler context
    const readHandler = storageHandler(async () => {
      const rows = await getDb()
        .select()
        .from(documents)
        .where(eq(documents.id, docId));
      return Response.json({ rows });
    });

    const readRes = await runWithFirestoreToken(token, () => readHandler());
    assert.equal(readRes.status, 200);
    const readJson = (await readRes.json()) as { rows: Array<{ id: string; documentNo: string }> };
    assert.equal(readJson.rows.length, 1);
    assert.equal(readJson.rows[0]?.documentNo, "QT-2026-0001");

    // Verify EVERY single Firestore REST call made across the entire test suite carried a Bearer token
    const unauthenticatedCalls = fsMock.requestLog.filter((r) => !r.hasBearer);
    assert.equal(unauthenticatedCalls.length, 0);
  });
});
