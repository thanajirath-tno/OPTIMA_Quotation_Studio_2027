"use client";

import { useEffect, useState } from "react";
import { fetchWithAuth } from "./api-read";

const MAX_CACHE_ENTRIES = 24;
const signatureDataUrlCache = new Map<string, string>();
const inflightFetches = new Map<string, Promise<string>>();

function rememberCachedSignature(key: string, dataUrl: string) {
  if (signatureDataUrlCache.has(key)) {
    signatureDataUrlCache.delete(key);
  }
  signatureDataUrlCache.set(key, dataUrl);
  while (signatureDataUrlCache.size > MAX_CACHE_ENTRIES) {
    const oldest = signatureDataUrlCache.keys().next().value;
    if (!oldest) break;
    signatureDataUrlCache.delete(oldest);
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Failed to read signature blob"));
    reader.onabort = () => reject(new Error("Signature read aborted"));
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Invalid signature data"));
    };
    reader.readAsDataURL(blob);
  });
}

async function fetchAuthenticatedSignatureDataUrl(key: string): Promise<string> {
  const cached = signatureDataUrlCache.get(key);
  if (cached) return cached;

  const existing = inflightFetches.get(key);
  if (existing) return existing;

  const task = (async () => {
    try {
      const response = await fetchWithAuth(`/api/signatures/${encodeURIComponent(key)}`, {
        cache: "no-store",
      });
      if (!response.ok) return "";
      const blob = await response.blob();
      if (!blob.size) return "";
      const dataUrl = await blobToDataUrl(blob);
      if (dataUrl.startsWith("data:image/")) {
        rememberCachedSignature(key, dataUrl);
        return dataUrl;
      }
      return "";
    } catch {
      return "";
    } finally {
      inflightFetches.delete(key);
    }
  })();

  inflightFetches.set(key, task);
  return task;
}

/**
 * Resolves a signature image source reliably in both cookie sessions and
 * cookie-blocked iframe sessions authenticated via Firebase ID tokens.
 */
export function useAuthenticatedSignatureSrc(
  signatureKey?: string,
  pendingDataUrl?: string,
): string {
  const key = (signatureKey ?? "").trim();
  const isQaTestEnv =
    typeof window === "undefined" || window.location.hostname === "qa.invalid";

  const [resolved, setResolved] = useState<{ key: string; src: string }>(() => ({
    key,
    src: key ? signatureDataUrlCache.get(key) ?? "" : "",
  }));

  useEffect(() => {
    if (pendingDataUrl || !key || isQaTestEnv) return;
    const cached = signatureDataUrlCache.get(key);
    if (cached) {
      queueMicrotask(() => setResolved({ key, src: cached }));
      return;
    }
    let active = true;
    void fetchAuthenticatedSignatureDataUrl(key).then((dataUrl) => {
      if (!active) return;
      setResolved({
        key,
        src: dataUrl || `/api/signatures/${encodeURIComponent(key)}`,
      });
    });
    return () => {
      active = false;
    };
  }, [key, pendingDataUrl, isQaTestEnv]);

  if (pendingDataUrl) return pendingDataUrl;
  if (!key) return "";
  if (isQaTestEnv) return `/api/signatures/${key}`;
  const cached = signatureDataUrlCache.get(key);
  if (cached) return cached;
  if (resolved.key === key && resolved.src) return resolved.src;
  return "";
}
