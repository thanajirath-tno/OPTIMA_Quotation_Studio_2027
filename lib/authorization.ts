import { eq } from "../db/query";
import { getDb } from "../db";
import { appUsers } from "../db/schema";
import { getChatGPTUser, type ChatGPTUser } from "../app/chatgpt-auth";

// Keep the existing administrator available throughout enrollment and recovery.
export const BOOTSTRAP_ADMIN = (process.env.OPTIMA_BOOTSTRAP_EMAIL ?? "bootstrap-admin@example.invalid").trim().toLowerCase();
export const normalizedEmail = (email: string) => email.trim().toLowerCase();
export async function accessRole(user: { email: string }): Promise<"ADMIN" | "USER" | null> {
  if (normalizedEmail(user.email) === BOOTSTRAP_ADMIN) return "ADMIN";
  const [entry] = await getDb().select().from(appUsers).where(eq(appUsers.email, normalizedEmail(user.email))).limit(1);
  return entry?.active ? entry.role === "ADMIN" ? "ADMIN" : "USER" : null;
}
export async function isAdmin(user: { email: string }) { return await accessRole(user) === "ADMIN"; }
export async function getAllowedUser(): Promise<ChatGPTUser | null> {
  const user = await getChatGPTUser();
  return user && await accessRole(user) ? user : null;
}
