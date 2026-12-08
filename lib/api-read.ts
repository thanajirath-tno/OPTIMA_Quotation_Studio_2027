import { getClientFirebaseAuthHeaders } from "./firebase-client";

async function mergeAuthHeaders(
  headers?: HeadersInit,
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
  const hasToken = Object.keys(merged).some(
    (key) => key.toLowerCase() === "x-firebase-id-token",
  );
  if (!hasToken) {
    const fbHeaders = await getClientFirebaseAuthHeaders();
    Object.assign(merged, fbHeaders);
  }
  return merged;
}

export async function fetchWithAuth(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const headers = await mergeAuthHeaders(init?.headers);
  const nextInit: RequestInit = {
    ...init,
    ...(Object.keys(headers).length ? { headers } : {}),
  };
  return fetch(input, nextInit);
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
        const init: RequestInit = Object.keys(merged).length
          ? { signal: controller.signal, headers: merged }
          : { signal: controller.signal };
        const response = await fetch(url, init);
        const data = (await response.json()) as T;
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
        const response = await fetch(url, {
          method: "POST",
          headers: merged,
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        return { response, data: (await response.json()) as T };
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
