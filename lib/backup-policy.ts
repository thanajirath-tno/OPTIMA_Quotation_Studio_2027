// Export and restore use the same bounded contract. A rejected export is not
// offered as a successful backup; administrators must use a reviewed staged
// recovery procedure above these limits, rather than receive an unusable ZIP.
export const BACKUP_FORMAT = "optima-quotation-backup-v3";
export const LEGACY_BACKUP_FORMAT = "optima-quotation-backup-v2";
export const BACKUP_LIMITS = Object.freeze({ zipBytes: 32 * 1024 * 1024, expandedBytes: 48 * 1024 * 1024, records: 1000, entries: 3000 });
export const SIGNATURE_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function checkBackupRecords(count: number) {
  if (count > BACKUP_LIMITS.records) throw new Error(`Backup exceeds the shared ${BACKUP_LIMITS.records.toLocaleString("en-US")} record limit. No backup or restore was completed. A staged administrator recovery is required; do not delete history to reduce the size.`);
}
export async function boundedRequestBytes(request: Request) {
  if (Number(request.headers.get("Content-Length")) > BACKUP_LIMITS.zipBytes) throw new Error("Backup exceeds the 32 MB ZIP limit");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Backup is empty");
  const chunks: Uint8Array[] = []; let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      length += value.length;
      if (length > BACKUP_LIMITS.zipBytes) { await reader.cancel(); throw new Error("Backup exceeds the 32 MB ZIP limit"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}
export const backupDigest = async (bytes: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource)), byte => byte.toString(16).padStart(2,"0")).join("");
