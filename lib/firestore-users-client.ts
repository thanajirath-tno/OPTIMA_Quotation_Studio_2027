"use client";

import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
} from "firebase/firestore";
import firebaseConfig from "../firebase-applet-config.json";
import {
  getFirebaseAuthClient,
  getFirestoreClient,
  OperationType,
} from "./firebase-client";

export interface ClientFirestoreAppUser {
  email: string;
  role: "ADMIN" | "USER";
  active: boolean;
  authProviderUid: string;
  legacyUserId: string;
  inviteSentAt: string;
  updatedAt: string;
  updatedByEmail: string;
}

export interface ClientFirestoreSetupToken {
  tokenHash: string;
  email: string;
  createdByEmail: string;
  createdAt: string;
  expiresAt: string;
  usedAt: string;
}

export type ClientFirestoreListResult =
  | { ok: true; users: ClientFirestoreAppUser[] }
  | {
      ok: false;
      code: string;
      message: string;
      tokenEmail?: string;
      databaseId?: string;
    };

export type ClientFirestoreWriteResult =
  | { ok: true }
  | {
      ok: false;
      code: string;
      message: string;
      tokenEmail?: string;
      databaseId?: string;
    };

const CORPORATE_EMAIL_PATTERN = /^[a-z0-9._%+-]+@optima-training\.com$/;
const TOKEN_HASH_PATTERN = /^[a-f0-9]{64}$/;

function normalizeEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function clampString(value: unknown, maxLen: number): string {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length > maxLen ? text.slice(0, maxLen) : text;
}

function isBrowserReady(): boolean {
  return typeof window !== "undefined" && window.location.hostname !== "qa.invalid";
}

async function waitForMatchingFirebaseUser(expectedEmail?: string) {
  if (!isBrowserReady()) return null;
  const auth = getFirebaseAuthClient();
  if (!auth.currentUser && typeof auth.authStateReady === "function") {
    await Promise.race([
      auth.authStateReady(),
      new Promise<void>((resolve) => window.setTimeout(resolve, 2500)),
    ]);
  }
  const current = auth.currentUser;
  if (!current) return null;
  const expected = normalizeEmail(expectedEmail);
  const actual = normalizeEmail(current.email);
  if (expected && actual && actual !== expected) {
    return null;
  }
  return current;
}

function logStructuredClientError(
  error: unknown,
  operationType: OperationType,
  path: string,
): { code: string; message: string; tokenEmail?: string; databaseId?: string } {
  const auth = isBrowserReady() ? getFirebaseAuthClient() : null;
  const currentUser = auth?.currentUser ?? null;
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code)
      : "firestore-error";
  const message = error instanceof Error ? error.message : String(error);
  const errInfo = {
    error: message,
    code,
    databaseId: firebaseConfig.firestoreDatabaseId || "(default)",
    operationType,
    path,
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) ?? [],
    },
  };
  console.error("Firestore Client Error:", JSON.stringify(errInfo));
  return {
    code,
    message,
    tokenEmail: currentUser?.email ?? undefined,
    databaseId: firebaseConfig.firestoreDatabaseId || "(default)",
  };
}

function sanitizeAppUserPayload(record: ClientFirestoreAppUser): ClientFirestoreAppUser | null {
  const email = normalizeEmail(record.email);
  if (!email || email.length > 254 || !CORPORATE_EMAIL_PATTERN.test(email)) {
    return null;
  }
  return {
    email,
    role: record.role === "ADMIN" ? "ADMIN" : "USER",
    active: Boolean(record.active),
    authProviderUid: clampString(record.authProviderUid, 128),
    legacyUserId: clampString(record.legacyUserId, 128),
    inviteSentAt: clampString(record.inviteSentAt, 64),
    updatedAt: clampString(record.updatedAt || new Date().toISOString(), 64),
    updatedByEmail: clampString(normalizeEmail(record.updatedByEmail), 254),
  };
}

export async function listUsersFromFirestoreClient(
  expectedEmail?: string,
): Promise<ClientFirestoreListResult> {
  if (!isBrowserReady()) {
    return { ok: false, code: "not-browser", message: "Client Firestore unavailable" };
  }
  const currentUser = await waitForMatchingFirebaseUser(expectedEmail);
  if (!currentUser) {
    return {
      ok: false,
      code: "auth-not-signed-in",
      message: "Firebase client session is not signed in",
      databaseId: firebaseConfig.firestoreDatabaseId || "(default)",
    };
  }
  try {
    const db = getFirestoreClient();
    const snap = await getDocs(query(collection(db, "app_users"), limit(500)));
    const users: ClientFirestoreAppUser[] = [];
    for (const entry of snap.docs) {
      const data = entry.data();
      const email = normalizeEmail(data.email || entry.id);
      if (!email) continue;
      users.push({
        email,
        role: data.role === "ADMIN" ? "ADMIN" : "USER",
        active: Boolean(data.active),
        authProviderUid: clampString(data.authProviderUid, 128),
        legacyUserId: clampString(data.legacyUserId, 128),
        inviteSentAt: clampString(data.inviteSentAt, 64),
        updatedAt: clampString(data.updatedAt || new Date().toISOString(), 64),
        updatedByEmail: clampString(data.updatedByEmail, 254),
      });
    }
    users.sort((a, b) => a.email.localeCompare(b.email));
    return { ok: true, users };
  } catch (error) {
    const info = logStructuredClientError(error, OperationType.LIST, "app_users");
    return { ok: false, ...info };
  }
}

export async function upsertUserToFirestoreClient(
  record: ClientFirestoreAppUser,
  expectedEmail?: string,
): Promise<ClientFirestoreWriteResult> {
  if (!isBrowserReady()) {
    return { ok: false, code: "not-browser", message: "Client Firestore unavailable" };
  }
  const payload = sanitizeAppUserPayload(record);
  if (!payload) {
    return { ok: false, code: "invalid-argument", message: "Invalid corporate email record" };
  }
  const currentUser = await waitForMatchingFirebaseUser(expectedEmail);
  if (!currentUser) {
    return {
      ok: false,
      code: "auth-not-signed-in",
      message: "Firebase client session is not signed in",
      databaseId: firebaseConfig.firestoreDatabaseId || "(default)",
    };
  }
  const path = `app_users/${payload.email}`;
  try {
    const db = getFirestoreClient();
    await setDoc(doc(db, "app_users", payload.email), payload);
    return { ok: true };
  } catch (error) {
    const info = logStructuredClientError(error, OperationType.WRITE, path);
    return { ok: false, ...info };
  }
}

export async function deleteUserFromFirestoreClient(
  email: string,
  expectedEmail?: string,
): Promise<ClientFirestoreWriteResult> {
  if (!isBrowserReady()) {
    return { ok: false, code: "not-browser", message: "Client Firestore unavailable" };
  }
  const normalized = normalizeEmail(email);
  if (!normalized || normalized.length > 254 || !CORPORATE_EMAIL_PATTERN.test(normalized)) {
    return { ok: false, code: "invalid-argument", message: "Invalid corporate email" };
  }
  const currentUser = await waitForMatchingFirebaseUser(expectedEmail);
  if (!currentUser) {
    return {
      ok: false,
      code: "auth-not-signed-in",
      message: "Firebase client session is not signed in",
      databaseId: firebaseConfig.firestoreDatabaseId || "(default)",
    };
  }
  const path = `app_users/${normalized}`;
  try {
    const db = getFirestoreClient();
    await deleteDoc(doc(db, "app_users", normalized));
    return { ok: true };
  } catch (error) {
    const info = logStructuredClientError(error, OperationType.DELETE, path);
    return { ok: false, ...info };
  }
}

export async function recordSetupTokenToFirestoreClient(
  record: ClientFirestoreSetupToken,
  expectedEmail?: string,
): Promise<ClientFirestoreWriteResult> {
  if (!isBrowserReady()) {
    return { ok: false, code: "not-browser", message: "Client Firestore unavailable" };
  }
  const tokenHash = clampString(record.tokenHash, 64).toLowerCase();
  const email = normalizeEmail(record.email);
  if (!TOKEN_HASH_PATTERN.test(tokenHash) || !CORPORATE_EMAIL_PATTERN.test(email)) {
    return { ok: false, code: "invalid-argument", message: "Invalid setup token record" };
  }
  const currentUser = await waitForMatchingFirebaseUser(expectedEmail);
  if (!currentUser) {
    return {
      ok: false,
      code: "auth-not-signed-in",
      message: "Firebase client session is not signed in",
      databaseId: firebaseConfig.firestoreDatabaseId || "(default)",
    };
  }
  const path = `password_setup_tokens/${tokenHash}`;
  try {
    const db = getFirestoreClient();
    await setDoc(doc(db, "password_setup_tokens", tokenHash), {
      tokenHash,
      email,
      createdByEmail: clampString(normalizeEmail(record.createdByEmail), 254),
      createdAt: clampString(record.createdAt, 64),
      expiresAt: clampString(record.expiresAt, 64),
      usedAt: clampString(record.usedAt, 64),
    });
    return { ok: true };
  } catch (error) {
    const info = logStructuredClientError(error, OperationType.CREATE, path);
    return { ok: false, ...info };
  }
}

export function getFirebaseConsoleRulesUrl(): string {
  const projectId = firebaseConfig.projectId || "";
  const databaseId = firebaseConfig.firestoreDatabaseId || "(default)";
  if (!projectId || projectId === "remixed-project-id") return "";
  return `https://console.firebase.google.com/project/${encodeURIComponent(projectId)}/firestore/databases/${encodeURIComponent(databaseId)}/rules`;
}
