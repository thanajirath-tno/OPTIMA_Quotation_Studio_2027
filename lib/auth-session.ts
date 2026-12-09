import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "../port/runtime";
import {
  getAuthProviderConfig,
  normalizeEmailAddress,
  refreshFirebaseIdToken,
} from "./auth-provider";
import { isFirestoreUsersConfigured } from "./firestore-users";

export const SESSION_COOKIE_NAME = "optima_session";
export const SESSION_TTL_SECONDS = 8 * 60 * 60; // 8 hours
const SESSION_PREFIX = "optima-records/v1/sessions/";

export type ServerSession = {
  id: string;
  userId: string;
  authUid: string;
  email: string;
  displayName: string;
  createdAt: number;
  expiresAt: number;
  revokedAt?: number;
  firebaseIdToken?: string;
  firebaseRefreshToken?: string;
  firebaseIdTokenExpiresAt?: number;
};

type EmailRevocationMarker = {
  revokedBefore: number;
  reason: string;
};

export type SessionLookupResult =
  | { status: "none" }
  | { status: "active"; session: ServerSession }
  | { status: "revoked_by_admin"; session: ServerSession };

const SESSION_SECRET_KEY = `${SESSION_PREFIX}_signing-secret.json`;
const autoSecretCache = new Map<string, string>();
const autoSecretInFlight = new Map<string, Promise<string>>();

function storeCacheKey(): string {
  return (process.env.OPTIMA_LOCAL_STORE ?? "__default__").trim() || "__default__";
}

async function resolveSessionSecret(): Promise<string> {
  const configured = getAuthProviderConfig().sessionSecret;
  if (configured) {
    return configured.length >= 32 ? configured : "";
  }
  const cacheKey = storeCacheKey();
  const cached = autoSecretCache.get(cacheKey);
  if (cached) return cached;
  const existingFlight = autoSecretInFlight.get(cacheKey);
  if (existingFlight) return existingFlight;

  const flight = (async () => {
    try {
      const existing = await env.BUCKET.get(SESSION_SECRET_KEY);
      if (existing) {
        const parsed = await existing.json<{ secret?: unknown }>();
        if (typeof parsed?.secret === "string" && parsed.secret.length >= 32) {
          autoSecretCache.set(cacheKey, parsed.secret);
          return parsed.secret;
        }
      }
    } catch {
      // Generate a fresh signing secret if none exists yet.
    }
    const generated = randomBytes(48).toString("hex");
    await env.BUCKET.put(
      SESSION_SECRET_KEY,
      JSON.stringify({ secret: generated, createdAt: Date.now() }),
      { httpMetadata: { contentType: "application/json" } },
    );
    autoSecretCache.set(cacheKey, generated);
    return generated;
  })();

  autoSecretInFlight.set(cacheKey, flight);
  try {
    return await flight;
  } finally {
    autoSecretInFlight.delete(cacheKey);
  }
}

function sessionKey(id: string): string {
  if (!/^[0-9a-f]{64}$/.test(id)) throw Error("Invalid session identifier");
  return `${SESSION_PREFIX}s-${id}.json`;
}

function emailRevocationKey(email: string): string {
  const hash = createHash("sha256").update(normalizeEmailAddress(email)).digest("hex");
  return `${SESSION_PREFIX}revoked-${hash}.json`;
}

function signSessionId(id: string, secret: string): string {
  return createHmac("sha256", secret).update(id).digest("base64url");
}

export function parseSignedSessionCookie(
  raw: string | undefined,
  secret: string,
): string | null {
  if (!raw || !secret || secret.length < 32) return null;
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const [id, providedSig] = parts;
  if (!/^[0-9a-f]{64}$/.test(id) || !/^[-_A-Za-z0-9]+$/.test(providedSig)) return null;
  const expectedSig = signSessionId(id, secret);
  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return id;
}

export async function createServerSession(input: {
  userId: string;
  authUid: string;
  email: string;
  displayName: string;
  firebaseIdToken?: string;
  firebaseRefreshToken?: string;
  firebaseIdTokenExpiresAt?: number;
}): Promise<{ session: ServerSession; cookieValue: string }> {
  const secret = await resolveSessionSecret();
  if (!secret || secret.length < 32) {
    throw Error("OPTIMA_AUTH_SESSION_SECRET must be configured with at least 32 characters");
  }
  const id = randomBytes(32).toString("hex");
  const now = Date.now();
  const session: ServerSession = {
    id,
    userId: input.userId,
    authUid: input.authUid,
    email: normalizeEmailAddress(input.email),
    displayName: input.displayName,
    createdAt: now,
    expiresAt: now + SESSION_TTL_SECONDS * 1000,
    ...(input.firebaseIdToken ? { firebaseIdToken: input.firebaseIdToken } : {}),
    ...(input.firebaseRefreshToken
      ? { firebaseRefreshToken: input.firebaseRefreshToken }
      : {}),
    ...(input.firebaseIdTokenExpiresAt
      ? { firebaseIdTokenExpiresAt: input.firebaseIdTokenExpiresAt }
      : {}),
  };
  await env.BUCKET.put(sessionKey(id), JSON.stringify(session), {
    httpMetadata: { contentType: "application/json" },
  });
  return {
    session,
    cookieValue: `${id}.${signSessionId(id, secret)}`,
  };
}

export async function getSessionFirebaseIdToken(
  session: ServerSession | undefined,
): Promise<string | undefined> {
  if (!session) return undefined;
  const now = Date.now();
  if (
    session.firebaseIdToken &&
    (!session.firebaseIdTokenExpiresAt ||
      session.firebaseIdTokenExpiresAt > now + 120_000)
  ) {
    return session.firebaseIdToken;
  }
  if (!session.firebaseRefreshToken) {
    return !session.firebaseIdTokenExpiresAt || session.firebaseIdTokenExpiresAt > now
      ? session.firebaseIdToken
      : undefined;
  }
  const refreshed = await refreshFirebaseIdToken(session.firebaseRefreshToken);
  if (!refreshed.ok) {
    return !session.firebaseIdTokenExpiresAt || session.firebaseIdTokenExpiresAt > now
      ? session.firebaseIdToken
      : undefined;
  }
  const updated: ServerSession = {
    ...session,
    firebaseIdToken: refreshed.idToken,
    firebaseRefreshToken: refreshed.refreshToken,
    firebaseIdTokenExpiresAt: Date.now() + refreshed.expiresInSec * 1000,
  };
  try {
    await env.BUCKET.put(sessionKey(session.id), JSON.stringify(updated), {
      httpMetadata: { contentType: "application/json" },
    });
  } catch {
    // Non-fatal: still return the freshly refreshed token for this request.
  }
  return refreshed.idToken;
}

export async function readServerSessionFromCookie(
  rawCookie: string | undefined,
  now = Date.now(),
): Promise<SessionLookupResult> {
  if (!rawCookie) return { status: "none" };
  const secret = await resolveSessionSecret();
  const id = parseSignedSessionCookie(rawCookie, secret);
  if (!id) return { status: "none" };
  try {
    const obj = await env.BUCKET.get(sessionKey(id));
    if (!obj) return { status: "none" };
    const session = await obj.json<ServerSession>();
    if (
      !session ||
      session.id !== id ||
      typeof session.email !== "string" ||
      typeof session.userId !== "string" ||
      typeof session.expiresAt !== "number" ||
      typeof session.createdAt !== "number"
    ) {
      return { status: "none" };
    }
    if (session.revokedAt !== undefined || session.expiresAt <= now) {
      return { status: "none" };
    }
    if (
      isFirestoreUsersConfigured() &&
      !getAuthProviderConfig().serviceAccountJson &&
      !session.firebaseIdToken &&
      !session.firebaseRefreshToken
    ) {
      // Legacy session created before Firestore token persistence cannot read/write Cloud Firestore.
      // Expire it automatically so the user signs in cleanly once and gets a full Firestore session.
      return { status: "none" };
    }
    const revObj = await env.BUCKET.get(emailRevocationKey(session.email));
    if (revObj) {
      const marker = await revObj.json<EmailRevocationMarker>();
      if (typeof marker?.revokedBefore === "number" && session.createdAt <= marker.revokedBefore) {
        if (marker.reason === "ACCOUNT_DISABLED") {
          return { status: "revoked_by_admin", session };
        }
        return { status: "none" };
      }
    }
    return { status: "active", session };
  } catch {
    return { status: "none" };
  }
}

export async function revokeServerSessionByCookie(rawCookie: string | undefined): Promise<boolean> {
  if (!rawCookie) return false;
  const secret = await resolveSessionSecret();
  const id = parseSignedSessionCookie(rawCookie, secret);
  if (!id) return false;
  try {
    const key = sessionKey(id);
    const obj = await env.BUCKET.get(key);
    if (!obj) return false;
    const session = await obj.json<ServerSession>();
    await env.BUCKET.put(
      key,
      JSON.stringify({ ...session, revokedAt: Date.now() }),
      { httpMetadata: { contentType: "application/json" } },
    );
    return true;
  } catch {
    return false;
  }
}

export async function revokeAllSessionsForEmail(
  email: string,
  reason = "ACCOUNT_DISABLED",
): Promise<void> {
  const marker: EmailRevocationMarker = {
    revokedBefore: Date.now(),
    reason,
  };
  await env.BUCKET.put(emailRevocationKey(email), JSON.stringify(marker), {
    httpMetadata: { contentType: "application/json" },
  });
}

export async function isEmailRevokedByAdmin(
  email: string,
  issuedAtMs?: number,
): Promise<boolean> {
  try {
    const revObj = await env.BUCKET.get(emailRevocationKey(email));
    if (!revObj) return false;
    const marker = await revObj.json<EmailRevocationMarker>();
    if (typeof marker?.revokedBefore !== "number") return false;
    if (marker.reason !== "ACCOUNT_DISABLED") return false;
    if (typeof issuedAtMs === "number" && Number.isFinite(issuedAtMs)) {
      return issuedAtMs <= marker.revokedBefore;
    }
    return true;
  } catch {
    return false;
  }
}

export function isHttpsRequest(request: Request): boolean {
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (proto === "https") return true;
  if (proto === "http") return false;
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

export function sessionCookieOptions(request: Request, maxAge: number) {
  const isHttps = isHttpsRequest(request);
  return {
    httpOnly: true,
    sameSite: isHttps ? ("none" as const) : ("lax" as const),
    secure: isHttps,
    ...(isHttps ? { partitioned: true } : {}),
    path: "/",
    maxAge,
  };
}

function normalizeHostPort(host: string | undefined): string {
  if (!host) return "";
  const trimmed = host.trim().toLowerCase();
  if (trimmed.endsWith(":443")) return trimmed.slice(0, -4);
  if (trimmed.endsWith(":80")) return trimmed.slice(0, -3);
  return trimmed;
}

export function isValidSameOriginRequest(request: Request): boolean {
  const originHeader = request.headers.get("origin");
  if (!originHeader) return true;
  let originHost = "";
  try {
    originHost = normalizeHostPort(new URL(originHeader).host);
  } catch {
    return false;
  }
  const forwardedHosts = (request.headers.get("x-forwarded-host") ?? "")
    .split(",")
    .map((entry) => normalizeHostPort(entry))
    .filter(Boolean);
  const hostHeader = normalizeHostPort(request.headers.get("host") ?? undefined);
  const publicOrigin = getAuthProviderConfig().publicOrigin;
  let publicHost = "";
  if (publicOrigin) {
    try {
      publicHost = normalizeHostPort(new URL(publicOrigin).host);
    } catch {
      publicHost = "";
    }
  }
  return Boolean(
    originHost &&
      (forwardedHosts.includes(originHost) ||
        originHost === hostHeader ||
        (publicHost && originHost === publicHost)),
  );
}
