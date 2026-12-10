"use client";

import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from "firebase/firestore";
import {
  getFirebaseAuthClient,
  getFirestoreClient,
  handleFirestoreError,
  OperationType,
} from "./firebase-client";

export type AutoSaveDocumentType = "QUOTATION" | "INVOICE" | "RECEIPT";
export type AutoSaveDocumentStatus = "DRAFT" | "ISSUED" | "PAID";
export type AutoSaveLang = "th" | "en";

export interface AutoSaveItemInput {
  id: string;
  mode?: "QUANTITY" | "AMOUNT" | "TEXT";
  category: string;
  description: string;
  details: string;
  qty: number;
  unit: string;
  unitPrice: number;
  discount: number;
  amount?: number;
  quantityText?: string;
  amountDisplay?: "OFFERED" | "INCLUDED";
  discountPrecision?: 6;
  netUnitPrice?: number;
}

export interface AutoSaveDraftInput {
  id?: string;
  documentType: AutoSaveDocumentType;
  documentNo: string;
  documentStatus: AutoSaveDocumentStatus;
  lang: AutoSaveLang;
  issueDate: string;
  validUntil: string;
  dueDate?: string;
  paymentDate?: string;
  currency: string;
  priceMode: "EXCLUDE" | "INCLUDE";
  vatRate: number;
  documentDiscount: number;
  withholdingTaxRate: 0 | 3;
  programTitle: string;
  projectCode: string;
  clientPo: string;
  clientBranch: string;
  relatedQuotationId: string;
  relatedQuotationNo: string;
  relatedInvoiceNo: string;
  paymentMethod: string;
  paymentReference: string;
  clientCompany: string;
  clientAddress: string;
  clientTaxId: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  issuerName: string;
  issuerPosition: string;
  issuerPhone: string;
  issuerEmail: string;
  paymentTerms: string;
  notes: string;
  optimaSignatoryName: string;
  optimaSignatoryPosition: string;
  clientSignatoryName: string;
  clientSignatoryPosition: string;
  signatureKey: string;
  signatureScale: number;
  showDiscount: boolean;
  discountPresentation?: "PERCENT" | "PRICES";
  hiddenDiscountAmount: "GROSS" | "NET";
  items: AutoSaveItemInput[];
}

export interface SanitizedDraftItem {
  id: string;
  mode: "QUANTITY" | "AMOUNT" | "TEXT";
  category: string;
  description: string;
  details: string;
  qty: number;
  unit: string;
  unitPrice: number;
  discount: number;
  amount: number;
  quantityText: string;
  amountDisplay?: "OFFERED" | "INCLUDED";
  discountPrecision?: 6;
  netUnitPrice?: number;
}

export interface SanitizedWorkspaceDraft {
  documentType: AutoSaveDocumentType;
  documentId: string;
  documentNo: string;
  documentStatus: AutoSaveDocumentStatus;
  lang: AutoSaveLang;
  issueDate: string;
  validUntil: string;
  dueDate: string;
  paymentDate: string;
  currency: "THB" | "USD" | "SGD";
  priceMode: "EXCLUDE" | "INCLUDE";
  vatRate: number;
  documentDiscount: number;
  withholdingTaxRate: 0 | 3;
  programTitle: string;
  projectCode: string;
  clientPo: string;
  clientBranch: string;
  relatedQuotationId: string;
  relatedQuotationNo: string;
  relatedInvoiceNo: string;
  paymentMethod: string;
  paymentReference: string;
  clientCompany: string;
  clientAddress: string;
  clientTaxId: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  issuerName: string;
  issuerPosition: string;
  issuerPhone: string;
  issuerEmail: string;
  paymentTerms: string;
  notes: string;
  optimaSignatoryName: string;
  optimaSignatoryPosition: string;
  clientSignatoryName: string;
  clientSignatoryPosition: string;
  signatureKey: string;
  signatureScale: number;
  showDiscount: boolean;
  discountPresentation: "PERCENT" | "PRICES";
  hiddenDiscountAmount: "GROSS" | "NET";
  items: SanitizedDraftItem[];
}

export interface LoadedFirestoreDraft {
  exists: boolean;
  draft: SanitizedWorkspaceDraft | null;
  updatedAtMs: number | null;
  fingerprint: string | null;
}

const VALID_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

function clampString(value: unknown, maxLen: number): string {
  const text = typeof value === "string" ? value : "";
  return text.length > maxLen ? text.slice(0, maxLen) : text;
}

function clampNumber(value: unknown, min: number, max: number, fallback = 0): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sanitizeSignatureKey(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  // Never store base64 data URLs or raw binary strings in Firestore.
  if (!raw || raw.startsWith("data:") || raw.length > 128) return "";
  return raw;
}

export function draftDocIdFor(documentType: AutoSaveDocumentType, documentId?: string): string {
  const cleanId = typeof documentId === "string" ? documentId.trim() : "";
  if (cleanId) {
    const candidate = `doc-${cleanId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120)}`;
    if (VALID_ID_PATTERN.test(candidate)) return candidate;
  }
  return `builder-${documentType}`;
}

export function sanitizeDraftForFirestore(input: AutoSaveDraftInput): SanitizedWorkspaceDraft {
  const documentType: AutoSaveDocumentType =
    input.documentType === "INVOICE" || input.documentType === "RECEIPT"
      ? input.documentType
      : "QUOTATION";
  const documentStatus: AutoSaveDocumentStatus =
    input.documentStatus === "ISSUED" || input.documentStatus === "PAID"
      ? input.documentStatus
      : "DRAFT";
  const lang: AutoSaveLang = input.lang === "en" ? "en" : "th";
  const currency: "THB" | "USD" | "SGD" =
    input.currency === "USD" || input.currency === "SGD" ? input.currency : "THB";
  const priceMode: "EXCLUDE" | "INCLUDE" =
    input.priceMode === "INCLUDE" ? "INCLUDE" : "EXCLUDE";
  const withholdingTaxRate: 0 | 3 = input.withholdingTaxRate === 0 ? 0 : 3;
  const discountPresentation: "PERCENT" | "PRICES" =
    input.discountPresentation === "PRICES" ? "PRICES" : "PERCENT";
  const hiddenDiscountAmount: "GROSS" | "NET" =
    input.hiddenDiscountAmount === "GROSS" ? "GROSS" : "NET";

  const rawItems = Array.isArray(input.items) ? input.items.slice(0, 100) : [];
  const items: SanitizedDraftItem[] = rawItems.map((item, idx) => {
    const mode: "QUANTITY" | "AMOUNT" | "TEXT" =
      item.mode === "AMOUNT" || item.mode === "TEXT" ? item.mode : "QUANTITY";
    const baseItem: SanitizedDraftItem = {
      id: clampString(item.id || `item-${idx + 1}`, 128) || `item-${idx + 1}`,
      mode,
      category: clampString(item.category, 200),
      description: clampString(item.description, 5000),
      details: clampString(item.details, 5000),
      qty: clampNumber(item.qty, 0, 1_000_000_000, 0),
      unit: clampString(item.unit, 100),
      unitPrice: clampNumber(item.unitPrice, 0, 100_000_000_000, 0),
      discount: clampNumber(item.discount, 0, 100, 0),
      amount: clampNumber(item.amount, 0, 100_000_000_000, 0),
      quantityText: clampString(item.quantityText, 200),
    };
    if (item.amountDisplay === "OFFERED" || item.amountDisplay === "INCLUDED") {
      baseItem.amountDisplay = item.amountDisplay;
    }
    if (item.discountPrecision === 6) {
      baseItem.discountPrecision = 6;
      if (typeof item.netUnitPrice === "number" && Number.isFinite(item.netUnitPrice) && item.netUnitPrice >= 0) {
        baseItem.netUnitPrice = clampNumber(item.netUnitPrice, 0, 100_000_000_000, 0);
      }
    }
    return baseItem;
  });

  return {
    documentType,
    documentId: clampString(input.id ?? "", 128),
    documentNo: clampString(input.documentNo, 100),
    documentStatus,
    lang,
    issueDate: clampString(input.issueDate, 32),
    validUntil: clampString(input.validUntil, 32),
    dueDate: clampString(input.dueDate ?? "", 32),
    paymentDate: clampString(input.paymentDate ?? "", 32),
    currency,
    priceMode,
    vatRate: clampNumber(input.vatRate, 0, 100, 7),
    documentDiscount: clampNumber(input.documentDiscount, 0, 1_000_000_000, 0),
    withholdingTaxRate,
    programTitle: clampString(input.programTitle, 5000),
    projectCode: clampString(input.projectCode, 120),
    clientPo: clampString(input.clientPo, 220),
    clientBranch: clampString(input.clientBranch, 120),
    relatedQuotationId: clampString(input.relatedQuotationId, 128),
    relatedQuotationNo: clampString(input.relatedQuotationNo, 100),
    relatedInvoiceNo: clampString(input.relatedInvoiceNo, 100),
    paymentMethod: clampString(input.paymentMethod, 200),
    paymentReference: clampString(input.paymentReference, 200),
    clientCompany: clampString(input.clientCompany, 500),
    clientAddress: clampString(input.clientAddress, 2000),
    clientTaxId: clampString(input.clientTaxId, 100),
    contactName: clampString(input.contactName, 200),
    contactPhone: clampString(input.contactPhone, 100),
    contactEmail: clampString(input.contactEmail, 254),
    issuerName: clampString(input.issuerName, 200),
    issuerPosition: clampString(input.issuerPosition, 200),
    issuerPhone: clampString(input.issuerPhone, 100),
    issuerEmail: clampString(input.issuerEmail, 254),
    paymentTerms: clampString(input.paymentTerms, 20000),
    notes: clampString(input.notes, 20000),
    optimaSignatoryName: clampString(input.optimaSignatoryName, 200),
    optimaSignatoryPosition: clampString(input.optimaSignatoryPosition, 200),
    clientSignatoryName: clampString(input.clientSignatoryName, 200),
    clientSignatoryPosition: clampString(input.clientSignatoryPosition, 200),
    signatureKey: sanitizeSignatureKey(input.signatureKey),
    signatureScale: clampNumber(input.signatureScale, 50, 300, 100),
    showDiscount: Boolean(input.showDiscount),
    discountPresentation,
    hiddenDiscountAmount,
    items,
  };
}

export function draftContentFingerprint(draft: SanitizedWorkspaceDraft): string {
  return JSON.stringify(draft);
}

export async function loadDraftFromFirestore(
  uid: string,
  draftId: string,
): Promise<LoadedFirestoreDraft> {
  if (!VALID_ID_PATTERN.test(uid) || !VALID_ID_PATTERN.test(draftId)) {
    return { exists: false, draft: null, updatedAtMs: null, fingerprint: null };
  }
  const path = `users/${uid}/autosaves/${draftId}`;
  try {
    const db = getFirestoreClient();
    const snap = await getDoc(doc(db, "users", uid, "autosaves", draftId));
    if (!snap.exists()) {
      return { exists: false, draft: null, updatedAtMs: null, fingerprint: null };
    }
    const raw = snap.data();
    const updatedAtField = raw.updatedAt;
    const updatedAtMs =
      updatedAtField instanceof Timestamp
        ? updatedAtField.toMillis()
        : typeof updatedAtField?.toMillis === "function"
          ? updatedAtField.toMillis()
          : Date.now();
    const sanitized = sanitizeDraftForFirestore({
      id: typeof raw.documentId === "string" && raw.documentId ? raw.documentId : undefined,
      documentType: raw.documentType,
      documentNo: raw.documentNo,
      documentStatus: raw.documentStatus,
      lang: raw.lang,
      issueDate: raw.issueDate,
      validUntil: raw.validUntil,
      dueDate: raw.dueDate,
      paymentDate: raw.paymentDate,
      currency: raw.currency,
      priceMode: raw.priceMode,
      vatRate: raw.vatRate,
      documentDiscount: raw.documentDiscount,
      withholdingTaxRate: raw.withholdingTaxRate,
      programTitle: raw.programTitle,
      projectCode: raw.projectCode,
      clientPo: raw.clientPo,
      clientBranch: raw.clientBranch,
      relatedQuotationId: raw.relatedQuotationId,
      relatedQuotationNo: raw.relatedQuotationNo,
      relatedInvoiceNo: raw.relatedInvoiceNo,
      paymentMethod: raw.paymentMethod,
      paymentReference: raw.paymentReference,
      clientCompany: raw.clientCompany,
      clientAddress: raw.clientAddress,
      clientTaxId: raw.clientTaxId,
      contactName: raw.contactName,
      contactPhone: raw.contactPhone,
      contactEmail: raw.contactEmail,
      issuerName: raw.issuerName,
      issuerPosition: raw.issuerPosition,
      issuerPhone: raw.issuerPhone,
      issuerEmail: raw.issuerEmail,
      paymentTerms: raw.paymentTerms,
      notes: raw.notes,
      optimaSignatoryName: raw.optimaSignatoryName,
      optimaSignatoryPosition: raw.optimaSignatoryPosition,
      clientSignatoryName: raw.clientSignatoryName,
      clientSignatoryPosition: raw.clientSignatoryPosition,
      signatureKey: raw.signatureKey,
      signatureScale: raw.signatureScale,
      showDiscount: raw.showDiscount,
      discountPresentation: raw.discountPresentation,
      hiddenDiscountAmount: raw.hiddenDiscountAmount,
      items: Array.isArray(raw.items) ? raw.items : [],
    });
    return {
      exists: true,
      draft: sanitized,
      updatedAtMs,
      fingerprint: draftContentFingerprint(sanitized),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

function extractErrorCodeAndMessage(error: unknown): { code: string; message: string } {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code).toLowerCase()
      : "";
  const rawMessage = error instanceof Error ? error.message : String(error ?? "");
  let message = rawMessage;
  if (rawMessage.startsWith("{")) {
    try {
      const parsed = JSON.parse(rawMessage) as { error?: unknown };
      if (typeof parsed.error === "string" && parsed.error) {
        message = parsed.error;
      }
    } catch {
      // Keep raw message if not valid JSON.
    }
  }
  return { code, message };
}

async function refreshClientFirebaseToken(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  try {
    const auth = getFirebaseAuthClient();
    if (!auth.currentUser) return false;
    await auth.currentUser.getIdToken(true);
    return true;
  } catch {
    return false;
  }
}

export interface AutoSaveErrorDiagnosis {
  kind: "offline" | "permission" | "auth" | "quota" | "unknown";
  message: string;
  retryable: boolean;
}

export function classifyAutoSaveError(
  error: unknown,
  lang: AutoSaveLang,
): AutoSaveErrorDiagnosis {
  const th = lang === "th";
  const { code, message } = extractErrorCodeAndMessage(error);
  const lower = `${code} ${message}`.toLowerCase();
  const isBrowserOffline =
    typeof navigator !== "undefined" && navigator.onLine === false;

  if (
    isBrowserOffline ||
    lower.includes("unavailable") ||
    lower.includes("offline") ||
    lower.includes("network") ||
    lower.includes("failed to fetch") ||
    lower.includes("deadline-exceeded")
  ) {
    return {
      kind: "offline",
      message: th
        ? "เชื่อมต่อคลาวด์ไม่ได้ชั่วคราว (ออฟไลน์/เครือข่ายขัดข้อง) — ฉบับร่างยังถูกสำรองไว้ในเบราว์เซอร์"
        : "Cloud sync offline or network interrupted — your draft is still backed up locally in this browser.",
      retryable: true,
    };
  }

  if (lower.includes("resource-exhausted") || lower.includes("quota")) {
    return {
      kind: "quota",
      message: th
        ? "ถึงขีดจำกัดการบันทึกรายวันของ Firestore — ฉบับร่างยังถูกสำรองไว้ในเบราว์เซอร์ และกดบันทึกเอกสารได้ตามปกติ"
        : "Daily Firestore write quota reached — your draft is still backed up locally in this browser.",
      retryable: false,
    };
  }

  if (lower.includes("unauthenticated") || lower.includes("auth/")) {
    return {
      kind: "auth",
      message: th
        ? "เซสชันคลาวด์หมดอายุ — กดลองใหม่ หรือลงชื่อเข้าใช้อีกครั้ง (ฉบับร่างยังถูกสำรองไว้ในเบราว์เซอร์)"
        : "Cloud session expired — click Retry or sign in again (draft is still backed up locally).",
      retryable: true,
    };
  }

  if (
    lower.includes("permission-denied") ||
    lower.includes("missing or insufficient permissions")
  ) {
    return {
      kind: "permission",
      message: th
        ? "สิทธิ์การบันทึกคลาวด์ถูกปฏิเสธ — กดลองใหม่เพื่อรีเฟรชสิทธิ์ (ฉบับร่างยังถูกสำรองไว้ในเบราว์เซอร์)"
        : "Cloud auto-save permission denied — click Retry to refresh access (draft is still backed up locally).",
      retryable: true,
    };
  }

  return {
    kind: "unknown",
    message: th
      ? "บันทึกคลาวด์ไม่สำเร็จชั่วคราว — กดลองใหม่ (ฉบับร่างยังถูกสำรองไว้ในเบราว์เซอร์)"
      : "Temporary cloud auto-save error — click Retry (draft is still backed up locally).",
    retryable: true,
  };
}

export async function saveDraftToFirestore(
  uid: string,
  draftId: string,
  input: AutoSaveDraftInput,
  existsOnServer: boolean,
): Promise<{ savedAtMs: number; fingerprint: string; existsOnServer: true }> {
  if (!VALID_ID_PATTERN.test(uid) || !VALID_ID_PATTERN.test(draftId)) {
    throw new Error("Invalid Firestore auto-save path identifier.");
  }
  const path = `users/${uid}/autosaves/${draftId}`;
  const db = getFirestoreClient();
  const ref = doc(db, "users", uid, "autosaves", draftId);
  const sanitized = sanitizeDraftForFirestore(input);
  const fingerprint = draftContentFingerprint(sanitized);

  const attemptUpdate = () =>
    updateDoc(ref, {
      ...sanitized,
      updatedAt: serverTimestamp(),
    });

  const attemptCreate = () =>
    setDoc(ref, {
      ownerId: uid,
      ...sanitized,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

  const selfHealLegacyDraft = async (): Promise<boolean> => {
    try {
      await deleteDoc(ref);
      await attemptCreate();
      return true;
    } catch {
      return false;
    }
  };

  if (existsOnServer) {
    try {
      await attemptUpdate();
      return { savedAtMs: Date.now(), fingerprint, existsOnServer: true };
    } catch (error) {
      const { code } = extractErrorCodeAndMessage(error);
      if (code === "not-found") {
        // Document was deleted remotely; fall through to create cleanly.
      } else if (code === "permission-denied" || code === "unauthenticated") {
        await refreshClientFirebaseToken();
        try {
          await attemptUpdate();
          return { savedAtMs: Date.now(), fingerprint, existsOnServer: true };
        } catch (retryError) {
          const { code: retryCode } = extractErrorCodeAndMessage(retryError);
          if (retryCode === "not-found") {
            // Fall through to create cleanly.
          } else if (retryCode === "permission-denied" && (await selfHealLegacyDraft())) {
            return { savedAtMs: Date.now(), fingerprint, existsOnServer: true };
          } else {
            handleFirestoreError(retryError, OperationType.UPDATE, path);
          }
        }
      } else {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    }
  }

  try {
    await attemptCreate();
    return { savedAtMs: Date.now(), fingerprint, existsOnServer: true };
  } catch (error) {
    const { code } = extractErrorCodeAndMessage(error);
    if (code === "permission-denied" || code === "unauthenticated") {
      try {
        await attemptUpdate();
        return { savedAtMs: Date.now(), fingerprint, existsOnServer: true };
      } catch (updateError) {
        const { code: updateCode } = extractErrorCodeAndMessage(updateError);
        if (updateCode === "permission-denied" || updateCode === "unauthenticated") {
          await refreshClientFirebaseToken();
          try {
            await attemptUpdate();
            return { savedAtMs: Date.now(), fingerprint, existsOnServer: true };
          } catch (refreshedUpdateError) {
            const { code: refreshedCode } = extractErrorCodeAndMessage(refreshedUpdateError);
            if (refreshedCode === "not-found") {
              try {
                await attemptCreate();
                return { savedAtMs: Date.now(), fingerprint, existsOnServer: true };
              } catch (finalCreateError) {
                handleFirestoreError(finalCreateError, OperationType.CREATE, path);
              }
            }
            if (refreshedCode === "permission-denied" && (await selfHealLegacyDraft())) {
              return { savedAtMs: Date.now(), fingerprint, existsOnServer: true };
            }
            handleFirestoreError(refreshedUpdateError, OperationType.UPDATE, path);
          }
        } else if (updateCode !== "not-found") {
          handleFirestoreError(updateError, OperationType.UPDATE, path);
        }
      }
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteDraftFromFirestore(uid: string, draftId: string): Promise<void> {
  if (!VALID_ID_PATTERN.test(uid) || !VALID_ID_PATTERN.test(draftId)) return;
  const path = `users/${uid}/autosaves/${draftId}`;
  try {
    const db = getFirestoreClient();
    await deleteDoc(doc(db, "users", uid, "autosaves", draftId));
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code?: unknown }).code)
        : "";
    if (code === "not-found") return;
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function formatAutoSaveTimeBangkok(timestampMs: number, lang: AutoSaveLang): string {
  const savedDate = new Date(timestampMs);
  const nowDate = new Date();
  const dayKey = (date: Date) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Bangkok",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);

  const timePart = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(savedDate);

  if (dayKey(savedDate) === dayKey(nowDate)) {
    return timePart;
  }

  const datePart = new Intl.DateTimeFormat(lang === "th" ? "th-TH" : "en-GB", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
  }).format(savedDate);

  return `${datePart}, ${timePart.slice(0, 5)}`;
}
