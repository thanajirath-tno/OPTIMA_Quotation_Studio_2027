import { eq } from "../db/query";
import { getDb } from "../db";
import { appUsers } from "../db/schema";
import {
  getSessionAuthResult,
  type ChatGPTUser,
} from "../app/chatgpt-auth";
import {
  isAllowedCorporateEmail,
  verifyFirebaseIdToken,
} from "./auth-provider";
import {
  decodeJwtExpiryMs,
  getSessionFirebaseIdToken,
  isEmailRevokedByAdmin,
  isValidSameOriginRequest,
  updateSessionFirebaseIdToken,
} from "./auth-session";
import {
  extractFirebaseIdTokenFromRequest,
  getFirestoreUser,
} from "./firestore-users";
import {
  bindFirestoreToken,
  runWithFirestoreToken,
} from "./firestore-context";
import { decodeJwtEmail } from "./firestore-records";

// Legacy constant preserved for existing system settings/directory row keys & backup metadata.
export const BOOTSTRAP_ADMIN = (
  process.env.OPTIMA_BOOTSTRAP_EMAIL ?? "bootstrap-admin@example.invalid"
)
  .trim()
  .toLowerCase();

export const normalizedEmail = (email: string) => email.trim().toLowerCase();

export const DEFAULT_INITIAL_ADMIN_EMAIL = "thanajirath@optima-training.com";

// Returns the configured Super Admin email for login authorization and exclusive user management.
export function bootstrapAdminEmail(): string {
  const configured = (process.env.OPTIMA_BOOTSTRAP_EMAIL ?? "").trim().toLowerCase();
  if (configured) return configured;
  if (process.env.OPTIMA_TRUST_OAI_HEADERS === "1") {
    return "bootstrap-admin@example.invalid";
  }
  return DEFAULT_INITIAL_ADMIN_EMAIL;
}

export function isSuperAdminEmail(email: string): boolean {
  const configured = bootstrapAdminEmail();
  return Boolean(configured && normalizedEmail(email) === configured);
}

export function systemSettingsRowEmail(): string {
  return BOOTSTRAP_ADMIN;
}

export async function accessRole(
  user: { email: string },
  idToken?: string,
): Promise<"ADMIN" | "USER" | null> {
  const email = normalizedEmail(user.email);
  const configuredBootstrap = bootstrapAdminEmail();
  if (configuredBootstrap && email === configuredBootstrap) return "ADMIN";
  const [entry] = await getDb()
    .select()
    .from(appUsers)
    .where(eq(appUsers.email, email))
    .limit(1);
  if (entry) {
    return entry.active ? (entry.role === "ADMIN" ? "ADMIN" : "USER") : null;
  }
  const remote = await getFirestoreUser(email, idToken);
  if (remote) {
    return remote.active ? (remote.role === "ADMIN" ? "ADMIN" : "USER") : null;
  }
  return null;
}

export async function isAdmin(user: { email: string }): Promise<boolean> {
  return (await accessRole(user)) === "ADMIN";
}

export async function getAllowedUser(): Promise<ChatGPTUser | null> {
  const auth = await getSessionAuthResult();
  if (auth.status !== "authenticated") return null;
  const firebaseIdToken = await getSessionFirebaseIdToken(auth.session);
  const role = await runWithFirestoreToken(firebaseIdToken, () =>
    accessRole(auth.user, firebaseIdToken),
  );
  return role ? auth.user : null;
}

export type ApiAuthResult =
  | {
      ok: true;
      user: ChatGPTUser;
      role: "ADMIN" | "USER";
      isSuperAdmin: boolean;
      authMethod: "session" | "iap" | "oai_header" | "firebase_token";
      firebaseIdToken?: string;
    }
  | {
      ok: false;
      response: Response;
    };

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function isMutatingMethod(method: string): boolean {
  const upper = method.toUpperCase();
  return upper === "POST" || upper === "PUT" || upper === "PATCH" || upper === "DELETE";
}

function extractBearerJwtFromRequest(request?: Request): string | undefined {
  if (!request) return undefined;
  const fromHeader = extractFirebaseIdTokenFromRequest(request);
  if (fromHeader) return fromHeader;
  const authHeader = request.headers.get("authorization")?.trim() ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) return undefined;
  const raw = authHeader.slice(7).trim();
  if (!raw || raw.length > 8192) return undefined;
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(raw)) return undefined;
  return raw;
}

export async function requireApiUser(request?: Request): Promise<ApiAuthResult> {
  const auth = await getSessionAuthResult();
  if (auth.status === "unauthenticated") {
    // Fallback: verify cryptographically signed Firebase ID token from request headers
    // so authenticated users never receive spurious 401s when iframe cookies are blocked
    // or ephemeral container session files are recycled.
    const rawToken = extractBearerJwtFromRequest(request);
    if (rawToken) {
      if (request && isMutatingMethod(request.method) && !isValidSameOriginRequest(request)) {
        return {
          ok: false,
          response: Response.json(
            { error: "Invalid request origin" },
            { status: 403, headers: NO_STORE_HEADERS },
          ),
        };
      }
      const verified = await verifyFirebaseIdToken(rawToken);
      if (verified && isAllowedCorporateEmail(verified.email)) {
        const revoked = await isEmailRevokedByAdmin(
          verified.email,
          verified.authTime * 1000,
        );
        if (revoked) {
          return {
            ok: false,
            response: Response.json(
              { error: "Account access has been revoked" },
              { status: 403, headers: NO_STORE_HEADERS },
            ),
          };
        }
        bindFirestoreToken(rawToken);
        const role = await accessRole({ email: verified.email }, rawToken);
        if (!role) {
          return {
            ok: false,
            response: Response.json(
              { error: "Account is not authorized or has been disabled" },
              { status: 403, headers: NO_STORE_HEADERS },
            ),
          };
        }
        const [entry] = await getDb()
          .select()
          .from(appUsers)
          .where(eq(appUsers.email, verified.email))
          .limit(1);
        return {
          ok: true,
          user: {
            userId: entry?.legacyUserId || verified.uid,
            email: verified.email,
            fullName: verified.displayName,
            displayName: verified.displayName,
          },
          role,
          isSuperAdmin: isSuperAdminEmail(verified.email),
          authMethod: "firebase_token",
          firebaseIdToken: rawToken,
        };
      }
    }

    return {
      ok: false,
      response: Response.json(
        { error: "Unauthorized" },
        { status: 401, headers: NO_STORE_HEADERS },
      ),
    };
  }

  if (
    request &&
    auth.authMethod === "session" &&
    isMutatingMethod(request.method) &&
    !isValidSameOriginRequest(request)
  ) {
    return {
      ok: false,
      response: Response.json(
        { error: "Invalid request origin" },
        { status: 403, headers: NO_STORE_HEADERS },
      ),
    };
  }

  if (auth.status === "revoked_by_admin") {
    return {
      ok: false,
      response: Response.json(
        { error: "Account access has been revoked" },
        { status: 403, headers: NO_STORE_HEADERS },
      ),
    };
  }

  const sessionIdToken = await getSessionFirebaseIdToken(auth.session);
  const headerIdToken = extractFirebaseIdTokenFromRequest(request);
  let firebaseIdToken = sessionIdToken;
  if (headerIdToken) {
    const headerEmail = decodeJwtEmail(headerIdToken);
    const expectedEmail = normalizedEmail(auth.user.email);
    const headerExp = decodeJwtExpiryMs(headerIdToken);
    const sessionExp = decodeJwtExpiryMs(sessionIdToken);
    const now = Date.now();
    const headerUsable =
      (!headerEmail || headerEmail === expectedEmail) &&
      (headerExp === null || headerExp > now + 5_000);
    const sessionExpiredOrStale =
      !sessionIdToken ||
      (sessionExp !== null && sessionExp <= now + 60_000) ||
      (headerExp !== null && sessionExp !== null && headerExp > sessionExp + 60_000);
    if (headerUsable && sessionExpiredOrStale) {
      firebaseIdToken = headerIdToken;
      if (auth.session && headerIdToken !== auth.session.firebaseIdToken) {
        const verifiedHeader = await verifyFirebaseIdToken(headerIdToken);
        if (verifiedHeader && normalizedEmail(verifiedHeader.email) === expectedEmail) {
          void updateSessionFirebaseIdToken(auth.session, headerIdToken);
        }
      }
    }
  }
  bindFirestoreToken(firebaseIdToken);

  const role = await accessRole(auth.user, firebaseIdToken);
  if (!role) {
    return {
      ok: false,
      response: Response.json(
        { error: "Account is not authorized or has been disabled" },
        { status: 403, headers: NO_STORE_HEADERS },
      ),
    };
  }

  return {
    ok: true,
    user: auth.user,
    role,
    isSuperAdmin: isSuperAdminEmail(auth.user.email),
    authMethod: auth.authMethod,
    firebaseIdToken,
  };
}

export async function requireApiAdmin(request?: Request): Promise<ApiAuthResult> {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth;
  if (auth.role !== "ADMIN") {
    return {
      ok: false,
      response: Response.json(
        { error: "Admin access required" },
        { status: 403, headers: NO_STORE_HEADERS },
      ),
    };
  }
  return auth;
}

export async function requireApiSuperAdmin(
  request?: Request,
): Promise<ApiAuthResult> {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth;
  if (!auth.isSuperAdmin) {
    return {
      ok: false,
      response: Response.json(
        { error: "Super Admin access required" },
        { status: 403, headers: NO_STORE_HEADERS },
      ),
    };
  }
  return auth;
}
