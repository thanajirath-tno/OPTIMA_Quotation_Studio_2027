import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isUsingTestAuthProvider } from "./auth-provider";

export interface FirestoreStoreConfig {
  projectId: string;
  databaseId: string;
}

interface TokenStore {
  token?: string;
}

const tokenContext = new AsyncLocalStorage<TokenStore>();
let cachedConfig: FirestoreStoreConfig | null | undefined;
let testConfigOverride: FirestoreStoreConfig | null | undefined;

export function setFirestoreStoreConfigForTests(
  config: FirestoreStoreConfig | null | undefined,
): void {
  testConfigOverride = config;
}

export function getFirestoreStoreConfig(): FirestoreStoreConfig | null {
  if (testConfigOverride !== undefined) {
    return testConfigOverride;
  }
  if (
    process.env.OPTIMA_TRUST_OAI_HEADERS === "1" ||
    process.env.OPTIMA_RUNTIME === "local" ||
    (process.env.OPTIMA_GCS_BUCKET ?? "").trim() ||
    isUsingTestAuthProvider()
  ) {
    return null;
  }

  if (cachedConfig !== undefined) return cachedConfig;

  const envProjectId = (process.env.OPTIMA_AUTH_PROJECT_ID ?? "").trim();
  const envDatabaseId = (process.env.OPTIMA_FIRESTORE_DATABASE_ID ?? "").trim();

  let fileProjectId = "";
  let fileDatabaseId = "";
  try {
    const raw = readFileSync(join(process.cwd(), "firebase-applet-config.json"), "utf8");
    const parsed = JSON.parse(raw) as {
      projectId?: unknown;
      firestoreDatabaseId?: unknown;
    };
    if (typeof parsed.projectId === "string") fileProjectId = parsed.projectId.trim();
    if (typeof parsed.firestoreDatabaseId === "string") {
      fileDatabaseId = parsed.firestoreDatabaseId.trim();
    }
  } catch {
    // Missing config file in isolated environments.
  }

  const projectId = envProjectId || fileProjectId;
  const databaseId = envDatabaseId || fileDatabaseId || "(default)";
  if (!projectId || projectId === "remixed-project-id") {
    cachedConfig = null;
    return null;
  }

  cachedConfig = { projectId, databaseId };
  return cachedConfig;
}

export function isFirestoreRecordStoreEnabled(): boolean {
  return getFirestoreStoreConfig() !== null;
}

export function runWithFirestoreToken<T>(
  token: string | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  const existing = tokenContext.getStore();
  if (existing && (!token || existing.token === token)) {
    return fn();
  }
  return tokenContext.run({ token: token?.trim() || existing?.token }, fn);
}

export function bindFirestoreToken(token: string | undefined): void {
  const trimmed = token?.trim();
  if (!trimmed) return;
  const store = tokenContext.getStore();
  if (store) {
    store.token = trimmed;
  }
}

export function getActiveFirestoreToken(): string | undefined {
  return tokenContext.getStore()?.token;
}

export function extractRequestBearerToken(request?: Request): string | undefined {
  if (!request) return undefined;
  const xHeader = request.headers.get("x-firebase-id-token")?.trim();
  if (xHeader && xHeader.length <= 8192 && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(xHeader)) {
    return xHeader;
  }
  const auth = request.headers.get("authorization")?.trim() ?? "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    const raw = auth.slice(7).trim();
    if (raw && raw.length <= 8192 && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(raw)) {
      return raw;
    }
  }
  return undefined;
}
