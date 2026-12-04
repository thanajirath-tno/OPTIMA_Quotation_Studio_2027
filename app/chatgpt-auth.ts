import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { verifiedIapUser } from "../port/identity";

export type ChatGPTUser = {
  userId: string;
  displayName: string;
  email: string;
  fullName: string | null;
};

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

function validLocalEmail(value: string | undefined): string | null {
  const email = (value ?? "").trim().toLowerCase();
  if (!email || email.length > 254) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

export async function getChatGPTUser(): Promise<ChatGPTUser | null> {
  const requestHeaders = await headers();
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
      userId,
      displayName: fullName ?? email,
      email,
      fullName,
    };
  }

  const iapUser = await verifiedIapUser(requestHeaders);
  if (iapUser) return iapUser;

  // In AI Studio Preview / non-IAP environments before Email OTP is wired,
  // enter Workspace directly unless explicitly signed out.
  if (!process.env.OPTIMA_IAP_AUDIENCE) {
    if (process.env.OPTIMA_LOCAL_SIGNED_OUT === "1") return null;
    let selectedEmail: string | null = null;
    try {
      const cookieStore = await cookies();
      if (cookieStore.get(LOCAL_SIGNED_OUT_COOKIE)?.value === "1") {
        return null;
      }
      selectedEmail = validLocalEmail(cookieStore.get(LOCAL_EMAIL_COOKIE)?.value);
    } catch {
      // Ignore outside request context
    }
    const localEmail = (
      process.env.OPTIMA_BOOTSTRAP_EMAIL ?? "bootstrap-admin@example.invalid"
    )
      .trim()
      .toLowerCase();
    const activeEmail = selectedEmail ?? localEmail;
    const isBootstrapAdmin = activeEmail === localEmail;
    return {
      userId: isBootstrapAdmin ? "optima-local-admin" : `local:${activeEmail}`,
      displayName: isBootstrapAdmin
        ? "OPTIMA Local Admin"
        : activeEmail.split("@")[0] || activeEmail,
      email: activeEmail,
      fullName: null,
    };
  }

  return null;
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
