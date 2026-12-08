import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { verifiedIapUser } from "../port/identity";
import {
  readServerSessionFromCookie,
  SESSION_COOKIE_NAME,
  type ServerSession,
} from "../lib/auth-session";

export type ChatGPTUser = {
  userId: string;
  displayName: string;
  email: string;
  fullName: string | null;
};

export type SessionAuthResult =
  | { status: "unauthenticated" }
  | {
      status: "authenticated";
      user: ChatGPTUser;
      authMethod: "session" | "iap" | "oai_header";
      session?: ServerSession;
    }
  | { status: "revoked_by_admin"; user: ChatGPTUser; authMethod: "session" };

const USER_ID_HEADER = "oai-authenticated-user-id";
const USER_EMAIL_HEADER = "oai-authenticated-user-email";
const USER_FULL_NAME_HEADER = "oai-authenticated-user-full-name";
const USER_FULL_NAME_ENCODING_HEADER =
  "oai-authenticated-user-full-name-encoding";
const PERCENT_ENCODED_UTF8 = "percent-encoded-utf-8";
const SIGN_IN_PATH = "/signin-with-chatgpt";
const SIGN_OUT_PATH = "/signout-with-chatgpt";
const CALLBACK_PATH = "/callback";
export const LOCAL_SIGNED_OUT_COOKIE = "optima_local_signed_out";
export const LOCAL_EMAIL_COOKIE = "optima_local_email";

export async function getSessionAuthResult(): Promise<SessionAuthResult> {
  try {
    const cookieStore = await cookies();
    const rawSessionCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (rawSessionCookie) {
      const lookup = await readServerSessionFromCookie(rawSessionCookie);
      if (lookup.status === "active") {
        const s = lookup.session;
        return {
          status: "authenticated",
          authMethod: "session",
          session: s,
          user: {
            userId: s.userId,
            displayName: s.displayName,
            email: s.email,
            fullName: s.displayName,
          },
        };
      }
      if (lookup.status === "revoked_by_admin") {
        const s = lookup.session;
        return {
          status: "revoked_by_admin",
          authMethod: "session",
          user: {
            userId: s.userId,
            displayName: s.displayName,
            email: s.email,
            fullName: s.displayName,
          },
        };
      }
    }
  } catch {
    // Ignore outside request context
  }

  const requestHeaders = await headers();

  // Cryptographically verified Cloud Run IAP assertion (preserved for Cloud Run deployments).
  const iapUser = await verifiedIapUser(requestHeaders);
  if (iapUser) {
    return {
      status: "authenticated",
      authMethod: "iap",
      user: iapUser,
    };
  }

  // Legacy ChatGPT host headers are accepted ONLY when explicitly enabled for isolated harness compatibility.
  if (process.env.OPTIMA_TRUST_OAI_HEADERS === "1") {
    const userId = requestHeaders.get(USER_ID_HEADER);
    const email = requestHeaders.get(USER_EMAIL_HEADER);
    if (userId && email) {
      const encodedFullName = requestHeaders.get(USER_FULL_NAME_HEADER);
      const fullName =
        encodedFullName &&
        requestHeaders.get(USER_FULL_NAME_ENCODING_HEADER) === PERCENT_ENCODED_UTF8
          ? safeDecodeURIComponent(encodedFullName)
          : null;

      return {
        status: "authenticated",
        authMethod: "oai_header",
        user: {
          userId,
          displayName: fullName ?? email,
          email,
          fullName,
        },
      };
    }
  }

  return { status: "unauthenticated" };
}

export async function getChatGPTUser(): Promise<ChatGPTUser | null> {
  const result = await getSessionAuthResult();
  return result.status === "authenticated" ? result.user : null;
}

export async function requireChatGPTUser(
  returnTo: string,
): Promise<ChatGPTUser> {
  const user = await getChatGPTUser();
  if (user) return user;

  redirect(chatGPTSignInPath(returnTo));
}

export function chatGPTSignInPath(returnTo: string): string {
  const safeReturnTo = safeRelativeReturnPath(returnTo);
  return `${SIGN_IN_PATH}?return_to=${encodeURIComponent(safeReturnTo)}`;
}

export function chatGPTSignOutPath(returnTo = "/"): string {
  const safeReturnTo = safeRelativeReturnPath(returnTo);
  return `${SIGN_OUT_PATH}?return_to=${encodeURIComponent(safeReturnTo)}`;
}

export function safeRelativeReturnPath(value: string): string {
  if (!value.startsWith("/") || value.startsWith("//")) return "/";

  let url: URL;
  try {
    url = new URL(value, "https://app.local");
  } catch {
    return "/";
  }
  if (url.origin !== "https://app.local") return "/";
  if (isReservedAuthPath(url.pathname)) return "/";

  return `${url.pathname}${url.search}${url.hash}`;
}

function isReservedAuthPath(pathname: string): boolean {
  return (
    pathname === SIGN_IN_PATH ||
    pathname === SIGN_OUT_PATH ||
    pathname === CALLBACK_PATH
  );
}

function safeDecodeURIComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}
