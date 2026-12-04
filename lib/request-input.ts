export class RequestInputError extends Error {
  constructor(message: string, public readonly status: 400 | 413 = 400) { super(message); }
}

// Bound the body while reading it, even when Content-Length is absent or false.
// Thai UTF-8 document text fits within this budget without trusting a header.
export async function readJsonObject(request: Request, maxBytes = 2 * 1024 * 1024): Promise<Record<string, unknown>> {
  const size = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(size) && size > maxBytes) throw new RequestInputError("Request exceeds the supported size", 413);
  const reader = request.body?.getReader();
  if (!reader) throw new RequestInputError("A JSON object is required");
  const chunks: Uint8Array[] = []; let length = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read(); if (done) break;
      length += value.byteLength;
      if (length > maxBytes) { await reader.cancel(); throw new RequestInputError("Request exceeds the supported size", 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  let input: unknown;
  try { input = JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(bytes)); }
  catch { throw new RequestInputError("Invalid JSON request"); }
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new RequestInputError("A JSON object is required");
  return input as Record<string, unknown>;
}

export function requestInputResponse(error: unknown): Response | null {
  return error instanceof RequestInputError ? Response.json({error:error.message},{status:error.status}) : null;
}
