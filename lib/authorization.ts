import { eq } from "../db/query";
import { getDb } from "../db";
import { appUsers } from "../db/schema";
import {
  getChatGPTUser,
  getSessionAuthResult,
  type ChatGPTUser,
} from "../app/chatgpt-auth";
import { isValidSameOriginRequest } from "./auth-session";
import {
  extractFirebaseIdTokenFromRequest,
  getFirestoreUser,
} from "./firestore-users";

// Legacy constant preserved for existing system settings/directory row keys & backup metadata.
export const BOOTSTRAP_ADMIN = (
  process.env.OPTIMA_BOOTSTRAP_EMAIL ?? "bootstrap-admin@example.invalid"
)
  .trim()
  .toLowerCase();

export const normalizedEmail = (email: string) => email.trim().toLowerCase();

export const DEFAULT_INITIAL_ADMIN_EMAIL = "thanajirath@optima-training.com";

// Returns the configured initial administrator email for login authorization.
export function bootstrapAdminEmail(): string {
  const configured = (process.env.OPTIMA_BOOTSTRAP_EMAIL ?? "").trim().toLowerCase();
  if (configured) return configured;
  if (process.env.OPTIMA_TRUST_OAI_HEADERS === "1") {
    return "bootstrap-admin@example.invalid";
  }
  return DEFAULT_INITIAL_ADMIN_EMAIL;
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
  const user = await getChatGPTUser();
  return user && (await accessRole(user)) ? user : null;
}

export type ApiAuthResult =
  | {
      ok: true;
      user: ChatGPTUser;
      role: "ADMIN" | "USER";
      authMethod: "session" | "iap" | "oai_header";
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

export async function requireApiUser(request?: Request): Promise<ApiAuthResult> {
  const auth = await getSessionAuthResult();
  if (auth.status === "unauthenticated") {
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

  const role = await accessRole(
    auth.user,
    extractFirebaseIdTokenFromRequest(request),
  );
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
    authMethod: auth.authMethod,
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
