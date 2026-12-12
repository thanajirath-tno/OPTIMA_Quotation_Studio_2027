import { getClientFirebaseAuthHeaders } from "./firebase-client";

function findHeaderKey(
  headers: Record<string, string>,
  targetLower: string,
): string | undefined {
  return Object.keys(headers).find((key) => key.toLowerCase() === targetLower);
}

async function mergeAuthHeaders(
  headers?: HeadersInit,
  forceRefresh = false,
): Promise<Record<string, string>> {
  const merged: Record<string, string> = {};
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      merged[key] = value;
    });
  } else if (Array.isArray(headers)) {
    for (const [key, value] of headers) {
      merged[key] = value;
    }
  } else if (headers) {
    Object.assign(merged, headers);
  }
  const existingKey = findHeaderKey(merged, "x-firebase-id-token");
  if (!existingKey || forceRefresh) {
    const fbHeaders = await getClientFirebaseAuthHeaders(undefined, forceRefresh);
    if (fbHeaders["X-Firebase-Id-Token"]) {
      if (existingKey && existingKey !== "X-Firebase-Id-Token") {
        delete merged[existingKey];
      }
      merged["X-Firebase-Id-Token"] = fbHeaders["X-Firebase-Id-Token"];
    }
  }
  return merged;
}

function fallbackHttpError(status: number): string {
  if (status === 401) return "Unauthorized";
  if (status === 403) {
    return "ไม่มีสิทธิ์หรือคำขอถูกปฏิเสธ กรุณารีเฟรชหน้าแล้วลองใหม่ / Request forbidden (403).";
  }
  if (status === 413) {
    return "ข้อมูลหรือไฟล์ลายเซ็นมีขนาดใหญ่เกินไป / Request payload is too large (413).";
  }
  if (status >= 500) {
    return `เซิร์ฟเวอร์ตอบกลับผิดพลาด (${status}) กรุณาลองใหม่อีกครั้ง / Server error (${status}).`;
  }
  return `คำขอไม่สำเร็จ (${status || "error"}) / Request failed (${status || "error"}).`;
}

export async function parseApiBody<T>(response: Response): Promise<T> {
  const contentType =
    typeof response.headers?.get === "function"
      ? (response.headers.get("content-type") ?? "").toLowerCase()
      : "";
  if (
    contentType &&
    !contentType.includes("json") &&
    typeof response.text === "function"
  ) {
    const text = await response.text();
    try {
      return JSON.parse(text) as T;
    } catch {
      if (!response.ok) {
        return { error: fallbackHttpError(response.status) } as T;
      }
      throw new Error(fallbackHttpError(response.status));
    }
  }
  try {
    return (await response.json()) as T;
  } catch (error) {
    if (!response.ok) {
      return { error: fallbackHttpError(response.status) } as T;
    }
    throw error;
  }
}

async function retryWithFreshToken(
  input: RequestInfo | URL,
  baseHeaders: Record<string, string>,
  initBuilder: (headers: Record<string, string>) => RequestInit,
  firstResponse: Response,
): Promise<Response> {
  if (firstResponse.status !== 401) return firstResponse;
  const fresh = await getClientFirebaseAuthHeaders(undefined, true);
  const freshToken = fresh["X-Firebase-Id-Token"];
  const prevKey = findHeaderKey(baseHeaders, "x-firebase-id-token");
  const prevToken = prevKey ? baseHeaders[prevKey] : "";
  if (!freshToken || (prevToken && freshToken === prevToken)) return firstResponse;
  const retryHeaders: Record<string, string> = { ...baseHeaders };
  if (prevKey && prevKey !== "X-Firebase-Id-Token") {
    delete retryHeaders[prevKey];
  }
  retryHeaders["X-Firebase-Id-Token"] = freshToken;
  return fetch(input, initBuilder(retryHeaders));
}

export async function fetchWithAuth(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const headers = await mergeAuthHeaders(init?.headers);
  const buildInit = (nextHeaders: Record<string, string>): RequestInit => ({
    credentials: "same-origin",
    ...init,
    ...(Object.keys(nextHeaders).length ? { headers: nextHeaders } : {}),
  });
  const response = await fetch(input, buildInit(headers));
  return retryWithFreshToken(input, headers, buildInit, response);
}

/** Bound both headers and JSON body reads. Writes keep their explicit retry IDs. */
export async function readApiJson<T>(
  url: string,
  timeoutMs = 30000,
  headers?: Record<string, string>,
): Promise<{ response: Response; data: T }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      (async () => {
        const merged = await mergeAuthHeaders(headers);
        const buildInit = (nextHeaders: Record<string, string>): RequestInit =>
          Object.keys(nextHeaders).length
            ? { credentials: "same-origin", signal: controller.signal, headers: nextHeaders }
            : { credentials: "same-origin", signal: controller.signal };
        const first = await fetch(url, buildInit(merged));
        const response = await retryWithFreshToken(url, merged, buildInit, first);
        const data = await parseApiBody<T>(response);
        return { response, data };
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new Error(
              "Loading timed out. Your draft is preserved. Please retry.",
            ),
          );
          controller.abort();
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

// Bounded JSON mutations retain the caller's draft after an uncertain response.
// A timed-out server write may already have committed; callers must reload or
// use their revision/request identity rather than assume it was rolled back.
export async function postApiJson<T>(
  url: string,
  payload: unknown,
  timeoutMs = 30000,
): Promise<{ response: Response; data: T }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      (async () => {
        const merged = await mergeAuthHeaders({
          "Content-Type": "application/json",
        });
        const body = JSON.stringify(payload);
        const buildInit = (nextHeaders: Record<string, string>): RequestInit => ({
          method: "POST",
          credentials: "same-origin",
          headers: nextHeaders,
          body,
          signal: controller.signal,
        });
        const first = await fetch(url, buildInit(merged));
        const response = await retryWithFreshToken(url, merged, buildInit, first);
        const data = await parseApiBody<T>(response);
        return { response, data };
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new Error(
              "Save response timed out. Your inputs are retained; reload to confirm the saved revision before retrying. การตอบกลับหมดเวลา ข้อมูลที่กรอกยังอยู่ กรุณาตรวจฉบับที่บันทึกก่อนลองใหม่",
            ),
          );
          controller.abort();
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
