"use client";

import { getApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";
import { doc, getDocFromServer, getFirestore, type Firestore } from "firebase/firestore";
import firebaseConfig from "../firebase-applet-config.json";

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: Array<{
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }>;
  };
}

let cachedApp: FirebaseApp | null = null;
let cachedDb: Firestore | null = null;
let cachedAuth: Auth | null = null;
let connectionProbeStarted = false;

export function getFirebaseApp(): FirebaseApp {
  if (!cachedApp) {
    cachedApp = getApps().length ? getApp() : initializeApp(firebaseConfig);
  }
  return cachedApp;
}

export function getFirebaseAuthClient(): Auth {
  if (!cachedAuth) {
    cachedAuth = getAuth(getFirebaseApp());
  }
  return cachedAuth;
}

export function getFirestoreClient(): Firestore {
  if (!cachedDb) {
    const app = getFirebaseApp();
    cachedDb = firebaseConfig.firestoreDatabaseId
      ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
      : getFirestore(app);
  }
  return cachedDb;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const auth = typeof window !== "undefined" ? getFirebaseAuthClient() : null;
  const currentUser = auth?.currentUser ?? null;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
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
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  if (typeof window === "undefined") return true;
  if (connectionProbeStarted) return true;
  connectionProbeStarted = true;
  try {
    const db = getFirestoreClient();
    await getDocFromServer(doc(db, "test", "connection"));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error(
        "Please check your Firebase configuration. Firestore client appears offline for database:",
        firebaseConfig.firestoreDatabaseId,
      );
      return false;
    }
    // Permission denied / not found confirms live connectivity to the configured Firestore database.
    return true;
  }
}

export async function getClientFirebaseAuthHeaders(
  expectedEmail?: string,
  forceRefresh = false,
): Promise<Record<string, string>> {
  if (typeof window === "undefined" || window.location.hostname === "qa.invalid") {
    return {};
  }
  try {
    const auth = getFirebaseAuthClient();
    if (!auth.currentUser && typeof auth.authStateReady === "function") {
      await Promise.race([
        auth.authStateReady(),
        new Promise<void>((resolve) => window.setTimeout(resolve, 2500)),
      ]);
    }
    const current = auth.currentUser;
    if (!current) return {};
    const expected = expectedEmail?.trim().toLowerCase() ?? "";
    const fbEmail = current.email?.trim().toLowerCase() ?? "";
    if (expected && fbEmail && fbEmail !== expected) {
      return {};
    }
    const token = await current.getIdToken(forceRefresh);
    return token ? { "X-Firebase-Id-Token": token } : {};
  } catch {
    return {};
  }
}
