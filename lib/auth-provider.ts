import { createPublicKey, createSign, verify, type JsonWebKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const DEFAULT_ALLOWED_EMAIL_DOMAIN = "optima-training.com";

export type ProviderSignInResult =
  | {
      ok: true;
      uid: string;
      email: string;
      emailVerified: boolean;
      displayName: string;
      idToken?: string;
      refreshToken?: string;
      expiresInSec?: number;
    }
  | {
      ok: false;
      code:
        | "NOT_CONFIGURED"
        | "INVALID_CREDENTIALS"
        | "EMAIL_PASSWORD_DISABLED"
        | "RATE_LIMITED"
        | "PROVIDER_UNAVAILABLE";
    };

export type ProviderResetVerifyResult =
  | { ok: true; email: string }
  | { ok: false; code: "NOT_CONFIGURED" | "EXPIRED_OR_INVALID" | "PROVIDER_UNAVAILABLE" };

export type ProviderResetConfirmResult =
  | { ok: true; email: string }
  | {
      ok: false;
      code: "NOT_CONFIGURED" | "EXPIRED_OR_INVALID" | "WEAK_PASSWORD" | "PROVIDER_UNAVAILABLE";
    };

export type ProviderInviteResult =
  | { ok: true; created: boolean; uid?: string; mode?: "admin_provisioned" | "reset_only" }
  | {
      ok: false;
      code:
        | "NOT_CONFIGURED"
        | "ADMIN_CREDENTIALS_MISSING"
        | "EMAIL_PASSWORD_DISABLED"
        | "PROVIDER_UNAVAILABLE";
    };

export type ProviderPasswordSetupResult =
  | {
      ok: true;
      email: string;
      uid?: string;
      created: boolean;
      idToken?: string;
      refreshToken?: string;
      expiresInSec?: number;
    }
  | {
      ok: false;
      code:
        | "NOT_CONFIGURED"
        | "WEAK_PASSWORD"
        | "ACCOUNT_ALREADY_EXISTS_RESET_SENT"
        | "EMAIL_PASSWORD_DISABLED"
        | "PROVIDER_UNAVAILABLE";
    };

export interface AuthProviderAdapter {
  isConfigured(): boolean;
  signInWithPassword(email: string, password: string): Promise<ProviderSignInResult>;
  sendPasswordResetLink(email: string, continueUrl?: string): Promise<{ ok: boolean; code?: string }>;
  ensureUserAndSendInvite(email: string, continueUrl?: string): Promise<ProviderInviteResult>;
  verifyPasswordResetCode(oobCode: string): Promise<ProviderResetVerifyResult>;
  confirmPasswordReset(oobCode: string, newPassword: string): Promise<ProviderResetConfirmResult>;
  provisionOrSetUserPassword?(
    email: string,
    newPassword: string,
    continueUrl?: string,
    options?: { createOnly?: boolean },
  ): Promise<ProviderPasswordSetupResult>;
}

type ProviderJwk = JsonWebKey & { kid?: string; kty?: string };
type BundledFirebaseConfig = { projectId: string; apiKey: string } | null;

const SECURETOKEN_JWKS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const IDENTITY_TOOLKIT_BASE = "https://identitytoolkit.googleapis.com/v1";

let jwksCache: { keys: ProviderJwk[]; expiresAt: number } | undefined;
let jwksInFlight: Promise<ProviderJwk[]> | undefined;
let testJwksOverride: { projectId: string; keys: ProviderJwk[] } | null = null;
let adminTokenCache: { value: string; expiresAt: number } | undefined;
let bundledFirebaseCache: BundledFirebaseConfig | undefined;
let testAdapter: AuthProviderAdapter | null = null;

function readBundledFirebaseConfig(): BundledFirebaseConfig {
  if (bundledFirebaseCache !== undefined) return bundledFirebaseCache;
  try {
    const raw = readFileSync(join(process.cwd(), "firebase-applet-config.json"), "utf8");
    const parsed = JSON.parse(raw) as { projectId?: unknown; apiKey?: unknown };
    const projectId = typeof parsed.projectId === "string" ? parsed.projectId.trim() : "";
    const apiKey = typeof parsed.apiKey === "string" ? parsed.apiKey.trim() : "";
    if (projectId && apiKey && projectId !== "remixed-project-id") {
      bundledFirebaseCache = { projectId, apiKey };
      return bundledFirebaseCache;
    }
  } catch {
    // No local firebase-applet-config.json present; rely on environment variables.
  }
  bundledFirebaseCache = null;
  return null;
}

export function allowedEmailDomain(): string {
  const configured = (process.env.OPTIMA_ALLOWED_EMAIL_DOMAIN ?? DEFAULT_ALLOWED_EMAIL_DOMAIN)
    .trim()
    .toLowerCase()
    .replace(/^@/, "");
  return configured || DEFAULT_ALLOWED_EMAIL_DOMAIN;
}

export function normalizeEmailAddress(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidEmailFormat(email: string): boolean {
  return (
    email.length > 3 &&
    email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  );
}

export function isAllowedCorporateEmail(value: string): boolean {
  const email = normalizeEmailAddress(value);
  if (!isValidEmailFormat(email)) return false;
  const domain = allowedEmailDomain();
  return email.endsWith("@" + domain);
}

export function getAuthProviderConfig() {
  const envProjectId = (process.env.OPTIMA_AUTH_PROJECT_ID ?? "").trim();
  const envApiKey = (process.env.OPTIMA_AUTH_API_KEY ?? "").trim();
  const bundled = envProjectId && envApiKey ? null : readBundledFirebaseConfig();
  const projectId = envProjectId || bundled?.projectId || "";
  const apiKey = envApiKey || bundled?.apiKey || "";
  const sessionSecret = (process.env.OPTIMA_AUTH_SESSION_SECRET ?? "").trim();
  const serviceAccountJson = (process.env.OPTIMA_AUTH_SERVICE_ACCOUNT_JSON ?? "").trim();
  const publicOrigin = (process.env.OPTIMA_PUBLIC_ORIGIN ?? "").trim().replace(/\/+$/, "");
  // If OPTIMA_AUTH_SESSION_SECRET is explicitly supplied, require >= 32 chars.
  // When unset, auth-session.ts automatically generates & persists a server-only signing secret in private storage.
  const hasValidSessionSecret = sessionSecret.length === 0 || sessionSecret.length >= 32;
  return {
    projectId,
    apiKey,
    sessionSecret,
    serviceAccountJson,
    publicOrigin,
    configured: Boolean(projectId && apiKey && hasValidSessionSecret),
  };
}

export function isPasswordAuthConfigured(): boolean {
  if (testAdapter) return testAdapter.isConfigured();
  return getAuthProviderConfig().configured;
}

export function setAuthProviderForTests(adapter: AuthProviderAdapter | null) {
  testAdapter = adapter;
}

export function setVerifyIdTokenJwksForTests(
  override: { projectId: string; keys: ProviderJwk[] } | null,
) {
  testJwksOverride = override;
}

export function isUsingTestAuthProvider(): boolean {
  return testAdapter !== null;
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(segment, "base64url").toString("utf8")) as Record<string, unknown>;
}

async function fetchGoogleSecureTokenJwks(forceRefresh = false): Promise<ProviderJwk[]> {
  if (!forceRefresh && jwksCache && jwksCache.expiresAt > Date.now()) return jwksCache.keys;
  if (!forceRefresh && jwksInFlight) return jwksInFlight;
  const fetchPromise = (async () => {
    const response = await fetch(SECURETOKEN_JWKS_URL, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw Error("Identity provider signing keys unavailable");
    const data = (await response.json()) as { keys?: ProviderJwk[] };
    if (!Array.isArray(data.keys) || !data.keys.length) {
      throw Error("Invalid identity provider key set");
    }
    const maxAgeMatch = response.headers.get("cache-control")?.match(/max-age=(\d+)/i);
    const ttlSeconds = Math.max(300, Math.min(3600, Number(maxAgeMatch?.[1] ?? 300)));
    jwksCache = { keys: data.keys, expiresAt: Date.now() + ttlSeconds * 1000 };
    return data.keys;
  })();
  jwksInFlight = fetchPromise;
  try {
    return await fetchPromise;
  } finally {
    if (jwksInFlight === fetchPromise) {
      jwksInFlight = undefined;
    }
  }
}

export function verifyFirebaseIdTokenWithKeys(
  token: string,
  projectId: string,
  keys: ProviderJwk[],
  nowSec = Date.now() / 1000,
): { uid: string; email: string; emailVerified: boolean; displayName: string; authTime: number } | null {
  try {
    if (
      !token ||
      !projectId ||
      token.length > 16_384 ||
      !/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/.test(token)
    ) {
      return null;
    }
    const [headerB64, payloadB64, signatureB64] = token.split(".");
    const header = decodeBase64UrlJson(headerB64);
    const payload = decodeBase64UrlJson(payloadB64);
    if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) {
      return null;
    }
    const expectedIssuer = `https://securetoken.google.com/${projectId}`;
    const exp = Number(payload.exp);
    const iat = Number(payload.iat);
    const authTime = Number(payload.auth_time);
    const sub = typeof payload.sub === "string" ? payload.sub.trim() : "";
    const email = typeof payload.email === "string" ? normalizeEmailAddress(payload.email) : "";
    if (
      payload.iss !== expectedIssuer ||
      payload.aud !== projectId ||
      !Number.isSafeInteger(exp) ||
      !Number.isSafeInteger(iat) ||
      !Number.isSafeInteger(authTime) ||
      exp < nowSec - 300 ||
      iat > nowSec + 300 ||
      authTime > nowSec + 300 ||
      exp <= iat ||
      !sub ||
      !isValidEmailFormat(email)
    ) {
      return null;
    }
    const jwk = keys.find((k) => k.kid === header.kid && k.kty === "RSA");
    if (!jwk) return null;
    const validSig = verify(
      "RSA-SHA256",
      Buffer.from(`${headerB64}.${payloadB64}`),
      createPublicKey({ key: jwk, format: "jwk" }),
      Buffer.from(signatureB64, "base64url"),
    );
    if (!validSig) return null;
    const name = typeof payload.name === "string" && payload.name.trim() ? payload.name.trim() : email;
    return {
      uid: sub,
      email,
      emailVerified: payload.email_verified === true,
      displayName: name,
      authTime,
    };
  } catch {
    return null;
  }
}

export async function verifyFirebaseIdToken(
  token: string,
): Promise<{ uid: string; email: string; emailVerified: boolean; displayName: string; authTime: number } | null> {
  if (!token) return null;
  if (testJwksOverride) {
    return verifyFirebaseIdTokenWithKeys(
      token,
      testJwksOverride.projectId,
      testJwksOverride.keys,
    );
  }
  if (isUsingTestAuthProvider()) return null;
  const cfg = getAuthProviderConfig();
  if (!cfg.configured || !cfg.projectId) return null;
  try {
    const keys = await fetchGoogleSecureTokenJwks();
    const first = verifyFirebaseIdTokenWithKeys(token, cfg.projectId, keys);
    if (first) return first;
    const freshKeys = await fetchGoogleSecureTokenJwks(true);
    return verifyFirebaseIdTokenWithKeys(token, cfg.projectId, freshKeys);
  } catch {
    return null;
  }
}

export async function getAdminAccessToken(): Promise<string | null> {
  if (adminTokenCache && adminTokenCache.expiresAt > Date.now()) {
    return adminTokenCache.value;
  }
  const { serviceAccountJson } = getAuthProviderConfig();
  if (serviceAccountJson) {
    try {
      const parsed = JSON.parse(serviceAccountJson) as {
        client_email?: string;
        private_key?: string;
        token_uri?: string;
      };
      if (!parsed.client_email || !parsed.private_key) return null;
      const now = Math.floor(Date.now() / 1000);
      const tokenUri = parsed.token_uri || "https://oauth2.googleapis.com/token";
      const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
      const claim = Buffer.from(
        JSON.stringify({
          iss: parsed.client_email,
          scope: "https://www.googleapis.com/auth/identitytoolkit",
          aud: tokenUri,
          iat: now,
          exp: now + 3600,
        }),
      ).toString("base64url");
      const signer = createSign("RSA-SHA256");
      signer.update(`${header}.${claim}`);
      const sig = signer.sign(parsed.private_key).toString("base64url");
      const assertion = `${header}.${claim}.${sig}`;
      const res = await fetch(tokenUri, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { access_token?: string; expires_in?: number };
      if (!data.access_token) return null;
      adminTokenCache = {
        value: data.access_token,
        expiresAt: Date.now() + Math.max(60, (data.expires_in ?? 300) - 60) * 1000,
      };
      return adminTokenCache.value;
    } catch {
      return null;
    }
  }

  // Fallback for Cloud Run runtime service identity (no JSON key file needed on GCP)
  try {
    const res = await fetch(
      "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
      {
        headers: { "Metadata-Flavor": "Google" },
        cache: "no-store",
        signal: AbortSignal.timeout(3000),
      },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) return null;
    adminTokenCache = {
      value: data.access_token,
      expiresAt: Date.now() + Math.max(60, (data.expires_in ?? 300) - 60) * 1000,
    };
    return adminTokenCache.value;
  } catch {
    return null;
  }
}

const googleIdentityPlatformAdapter: AuthProviderAdapter = {
  isConfigured() {
    return getAuthProviderConfig().configured;
  },

  async signInWithPassword(email, password) {
    const cfg = getAuthProviderConfig();
    if (!cfg.configured) return { ok: false, code: "NOT_CONFIGURED" };
    try {
      const res = await fetch(
        `${IDENTITY_TOOLKIT_BASE}/accounts:signInWithPassword?key=${encodeURIComponent(cfg.apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: normalizeEmailAddress(email),
            password,
            returnSecureToken: true,
          }),
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        idToken?: string;
        refreshToken?: string;
        expiresIn?: string;
        displayName?: string;
        error?: { message?: string };
      };
      if (!res.ok || !data.idToken) {
        const msg = data.error?.message ?? "";
        console.warn("OPTIMA_AUTH_SIGNIN_REJECTED", { status: res.status, code: msg || "UNKNOWN" });
        if (/TOO_MANY_ATTEMPTS_TRY_LATER/.test(msg)) {
          return { ok: false, code: "RATE_LIMITED" };
        }
        if (/OPERATION_NOT_ALLOWED|CONFIGURATION_NOT_FOUND/.test(msg)) {
          return { ok: false, code: "EMAIL_PASSWORD_DISABLED" };
        }
        if (
          /INVALID_LOGIN_CREDENTIALS|EMAIL_NOT_FOUND|INVALID_PASSWORD|USER_DISABLED/.test(
            msg,
          )
        ) {
          return { ok: false, code: "INVALID_CREDENTIALS" };
        }
        return { ok: false, code: "PROVIDER_UNAVAILABLE" };
      }
      let keys = await fetchGoogleSecureTokenJwks();
      let verified = verifyFirebaseIdTokenWithKeys(data.idToken, cfg.projectId, keys);
      if (!verified) {
        keys = await fetchGoogleSecureTokenJwks(true);
        verified = verifyFirebaseIdTokenWithKeys(data.idToken, cfg.projectId, keys);
      }
      if (!verified || verified.email !== normalizeEmailAddress(email)) {
        console.warn("OPTIMA_AUTH_TOKEN_VERIFY_FAILED", {
          verified: Boolean(verified),
          projectId: cfg.projectId,
        });
        return { ok: false, code: "PROVIDER_UNAVAILABLE" };
      }
      const parsedExpires = Number.parseInt(data.expiresIn ?? "3600", 10);
      const expiresInSec =
        Number.isFinite(parsedExpires) && parsedExpires > 60 ? parsedExpires : 3600;
      return {
        ok: true,
        uid: verified.uid,
        email: verified.email,
        emailVerified: verified.emailVerified,
        displayName:
          (typeof data.displayName === "string" && data.displayName.trim()) ||
          verified.displayName,
        idToken: data.idToken,
        refreshToken:
          typeof data.refreshToken === "string" && data.refreshToken.trim()
            ? data.refreshToken.trim()
            : undefined,
        expiresInSec,
      };
    } catch {
      return { ok: false, code: "PROVIDER_UNAVAILABLE" };
    }
  },

  async sendPasswordResetLink(email, continueUrl) {
    const cfg = getAuthProviderConfig();
    if (!cfg.configured) return { ok: false, code: "NOT_CONFIGURED" };
    const normalized = normalizeEmailAddress(email);
    const dispatchReset = async (url?: string) => {
      const payload: Record<string, string> = {
        requestType: "PASSWORD_RESET",
        email: normalized,
      };
      if (url) payload.continueUrl = url;
      const res = await fetch(
        `${IDENTITY_TOOLKIT_BASE}/accounts:sendOobCode?key=${encodeURIComponent(cfg.apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (res.ok) return { ok: true as const };
      const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      return { ok: false as const, code: data.error?.message ?? "PROVIDER_UNAVAILABLE" };
    };
    try {
      const first = await dispatchReset(continueUrl);
      if (first.ok) return first;
      if (continueUrl && /UNAUTHORIZED_DOMAIN|INVALID_CONTINUE_URI/i.test(first.code ?? "")) {
        console.warn("OPTIMA_RESET_CONTINUE_URL_FALLBACK", { code: first.code });
        return await dispatchReset(undefined);
      }
      return first;
    } catch {
      return { ok: false, code: "PROVIDER_UNAVAILABLE" };
    }
  },

  async ensureUserAndSendInvite(email, continueUrl) {
    const cfg = getAuthProviderConfig();
    if (!cfg.configured) return { ok: false, code: "NOT_CONFIGURED" };
    const normalized = normalizeEmailAddress(email);
    const adminToken = await getAdminAccessToken();

    if (!adminToken) {
      // Starter Tier Firebase projects do not allow server IAM user creation.
      // Send the password setup/reset link directly for accounts already added in Firebase Console.
      const resetSent = await this.sendPasswordResetLink(normalized, continueUrl);
      if (resetSent.ok) {
        return { ok: true, created: false, mode: "reset_only" };
      }
      if (/OPERATION_NOT_ALLOWED|CONFIGURATION_NOT_FOUND/.test(resetSent.code ?? "")) {
        return { ok: false, code: "EMAIL_PASSWORD_DISABLED" };
      }
      if (/EMAIL_NOT_FOUND/.test(resetSent.code ?? "")) {
        return { ok: false, code: "ADMIN_CREDENTIALS_MISSING" };
      }
      return { ok: false, code: "PROVIDER_UNAVAILABLE" };
    }

    try {
      const lookupRes = await fetch(
        `${IDENTITY_TOOLKIT_BASE}/projects/${encodeURIComponent(cfg.projectId)}/accounts:lookup`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ email: [normalized] }),
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!lookupRes.ok) return { ok: false, code: "PROVIDER_UNAVAILABLE" };
      const lookupData = (await lookupRes.json()) as {
        users?: Array<{ localId?: string; email?: string }>;
      };
      let uid = lookupData.users?.[0]?.localId;
      let created = false;

      if (!uid) {
        // Create account WITHOUT password; employee sets their own password via one-time link.
        const createRes = await fetch(
          `${IDENTITY_TOOLKIT_BASE}/projects/${encodeURIComponent(cfg.projectId)}/accounts`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
              email: normalized,
              emailVerified: true,
              disabled: false,
            }),
            cache: "no-store",
            signal: AbortSignal.timeout(10_000),
          },
        );
        if (!createRes.ok) return { ok: false, code: "PROVIDER_UNAVAILABLE" };
        const createdData = (await createRes.json()) as { localId?: string };
        uid = createdData.localId;
        created = true;
      }

      const resetSent = await this.sendPasswordResetLink(normalized, continueUrl);
      if (!resetSent.ok) {
        if (/OPERATION_NOT_ALLOWED|CONFIGURATION_NOT_FOUND/.test(resetSent.code ?? "")) {
          return { ok: false, code: "EMAIL_PASSWORD_DISABLED" };
        }
        return { ok: false, code: "PROVIDER_UNAVAILABLE" };
      }
      return { ok: true, created, uid, mode: "admin_provisioned" };
    } catch {
      return { ok: false, code: "PROVIDER_UNAVAILABLE" };
    }
  },

  async verifyPasswordResetCode(oobCode) {
    const cfg = getAuthProviderConfig();
    if (!cfg.configured) return { ok: false, code: "NOT_CONFIGURED" };
    try {
      const res = await fetch(
        `${IDENTITY_TOOLKIT_BASE}/accounts:resetPassword?key=${encodeURIComponent(cfg.apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ oobCode }),
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        email?: string;
        error?: { message?: string };
      };
      if (!res.ok || !data.email) {
        const msg = data.error?.message ?? "";
        if (/EXPIRED_OOB_CODE|INVALID_OOB_CODE|USER_DISABLED/.test(msg)) {
          return { ok: false, code: "EXPIRED_OR_INVALID" };
        }
        return { ok: false, code: "PROVIDER_UNAVAILABLE" };
      }
      return { ok: true, email: normalizeEmailAddress(data.email) };
    } catch {
      return { ok: false, code: "PROVIDER_UNAVAILABLE" };
    }
  },

  async confirmPasswordReset(oobCode, newPassword) {
    const cfg = getAuthProviderConfig();
    if (!cfg.configured) return { ok: false, code: "NOT_CONFIGURED" };
    try {
      const res = await fetch(
        `${IDENTITY_TOOLKIT_BASE}/accounts:resetPassword?key=${encodeURIComponent(cfg.apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ oobCode, newPassword }),
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        email?: string;
        error?: { message?: string };
      };
      if (!res.ok || !data.email) {
        const msg = data.error?.message ?? "";
        if (/EXPIRED_OOB_CODE|INVALID_OOB_CODE|USER_DISABLED/.test(msg)) {
          return { ok: false, code: "EXPIRED_OR_INVALID" };
        }
        if (/WEAK_PASSWORD/.test(msg)) {
          return { ok: false, code: "WEAK_PASSWORD" };
        }
        return { ok: false, code: "PROVIDER_UNAVAILABLE" };
      }
      return { ok: true, email: normalizeEmailAddress(data.email) };
    } catch {
      return { ok: false, code: "PROVIDER_UNAVAILABLE" };
    }
  },

  async provisionOrSetUserPassword(email, newPassword, continueUrl, options) {
    const cfg = getAuthProviderConfig();
    if (!cfg.configured) return { ok: false, code: "NOT_CONFIGURED" };
    const normalized = normalizeEmailAddress(email);
    const adminToken = await getAdminAccessToken();

    if (adminToken) {
      try {
        const lookupRes = await fetch(
          `${IDENTITY_TOOLKIT_BASE}/projects/${encodeURIComponent(cfg.projectId)}/accounts:lookup`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({ email: [normalized] }),
            cache: "no-store",
            signal: AbortSignal.timeout(10_000),
          },
        );
        if (!lookupRes.ok) return { ok: false, code: "PROVIDER_UNAVAILABLE" };
        const lookupData = (await lookupRes.json()) as {
          users?: Array<{ localId?: string }>;
        };
        const existingUid = lookupData.users?.[0]?.localId;

        if (existingUid) {
          if (options?.createOnly) {
            await this.sendPasswordResetLink(normalized, continueUrl);
            return { ok: false, code: "ACCOUNT_ALREADY_EXISTS_RESET_SENT" };
          }
          const updateRes = await fetch(
            `${IDENTITY_TOOLKIT_BASE}/projects/${encodeURIComponent(cfg.projectId)}/accounts:update`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${adminToken}`,
              },
              body: JSON.stringify({
                localId: existingUid,
                password: newPassword,
                emailVerified: true,
                disableUser: false,
              }),
              cache: "no-store",
              signal: AbortSignal.timeout(10_000),
            },
          );
          if (!updateRes.ok) {
            const errData = (await updateRes.json().catch(() => ({}))) as {
              error?: { message?: string };
            };
            if (/WEAK_PASSWORD/.test(errData.error?.message ?? "")) {
              return { ok: false, code: "WEAK_PASSWORD" };
            }
            return { ok: false, code: "PROVIDER_UNAVAILABLE" };
          }
          return { ok: true, email: normalized, uid: existingUid, created: false };
        }

        const createRes = await fetch(
          `${IDENTITY_TOOLKIT_BASE}/projects/${encodeURIComponent(cfg.projectId)}/accounts`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
              email: normalized,
              password: newPassword,
              emailVerified: true,
              disabled: false,
            }),
            cache: "no-store",
            signal: AbortSignal.timeout(10_000),
          },
        );
        if (!createRes.ok) {
          const errData = (await createRes.json().catch(() => ({}))) as {
            error?: { message?: string };
          };
          if (/WEAK_PASSWORD/.test(errData.error?.message ?? "")) {
            return { ok: false, code: "WEAK_PASSWORD" };
          }
          return { ok: false, code: "PROVIDER_UNAVAILABLE" };
        }
        const createdData = (await createRes.json()) as { localId?: string };
        return { ok: true, email: normalized, uid: createdData.localId, created: true };
      } catch {
        return { ok: false, code: "PROVIDER_UNAVAILABLE" };
      }
    }

    // Starter Tier (no IAM admin credentials): create Firebase Auth account directly using Email/Password signUp.
    try {
      const signUpRes = await fetch(
        `${IDENTITY_TOOLKIT_BASE}/accounts:signUp?key=${encodeURIComponent(cfg.apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: normalized,
            password: newPassword,
            returnSecureToken: true,
          }),
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
        },
      );
      const signUpData = (await signUpRes.json().catch(() => ({}))) as {
        localId?: string;
        idToken?: string;
        refreshToken?: string;
        expiresIn?: string;
        error?: { message?: string };
      };
      if (signUpRes.ok && signUpData.localId) {
        const parsedExpires = Number.parseInt(signUpData.expiresIn ?? "3600", 10);
        const expiresInSec =
          Number.isFinite(parsedExpires) && parsedExpires > 60 ? parsedExpires : 3600;
        return {
          ok: true,
          email: normalized,
          uid: signUpData.localId,
          created: true,
          ...(typeof signUpData.idToken === "string" && signUpData.idToken.trim()
            ? { idToken: signUpData.idToken.trim() }
            : {}),
          ...(typeof signUpData.refreshToken === "string" && signUpData.refreshToken.trim()
            ? { refreshToken: signUpData.refreshToken.trim() }
            : {}),
          expiresInSec,
        };
      }
      const msg = signUpData.error?.message ?? "";
      if (/WEAK_PASSWORD/.test(msg)) {
        return { ok: false, code: "WEAK_PASSWORD" };
      }
      if (/OPERATION_NOT_ALLOWED|CONFIGURATION_NOT_FOUND/.test(msg)) {
        return { ok: false, code: "EMAIL_PASSWORD_DISABLED" };
      }
      if (/EMAIL_EXISTS/.test(msg)) {
        // Account already exists in Firebase Auth without IAM update credentials;
        // dispatch Firebase's password reset link so the user can still set a new password safely.
        await this.sendPasswordResetLink(normalized, continueUrl);
        return { ok: false, code: "ACCOUNT_ALREADY_EXISTS_RESET_SENT" };
      }
      return { ok: false, code: "PROVIDER_UNAVAILABLE" };
    } catch {
      return { ok: false, code: "PROVIDER_UNAVAILABLE" };
    }
  },
};

export async function refreshFirebaseIdToken(refreshToken: string): Promise<
  | { ok: true; idToken: string; refreshToken: string; expiresInSec: number }
  | { ok: false }
> {
  const cfg = getAuthProviderConfig();
  if (!cfg.configured || !refreshToken.trim() || isUsingTestAuthProvider()) {
    return { ok: false };
  }
  try {
    const res = await fetch(
      `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(cfg.apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshToken.trim(),
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      },
    );
    if (!res.ok) return { ok: false };
    const data = (await res.json().catch(() => ({}))) as {
      id_token?: string;
      refresh_token?: string;
      expires_in?: string;
    };
    if (!data.id_token) return { ok: false };
    const parsedExpires = Number.parseInt(data.expires_in ?? "3600", 10);
    const expiresInSec =
      Number.isFinite(parsedExpires) && parsedExpires > 60 ? parsedExpires : 3600;
    return {
      ok: true,
      idToken: data.id_token,
      refreshToken: data.refresh_token || refreshToken.trim(),
      expiresInSec,
    };
  } catch {
    return { ok: false };
  }
}

export function getAuthProvider(): AuthProviderAdapter {
  return testAdapter ?? googleIdentityPlatformAdapter;
}
