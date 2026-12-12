import { mkdir, readFile, rename, rmdir, unlink, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { isFirestoreRecordStoreEnabled } from "../lib/firestore-context";
import {
  decodeAuditRow,
  deleteFirestoreViewAudits,
  fsGetDoc,
  listFirestoreViewAudits,
  loadFirestoreSignature,
  saveFirestoreSignature,
  saveFirestoreViewAudit,
} from "../lib/firestore-records";
import type { AuditRow } from "../db/schema";

const SIGNATURE_KEY_RE = /^signatures\/([0-9a-f-]{36})$/;
const VIEW_AUDIT_PREFIX = "pending-view-audit/";
const VIEW_AUDIT_KEY_RE = /^pending-view-audit\/([0-9a-f-]{36})\.json$/;

type Meta = { contentType?: string };
type Options = {
  httpMetadata?: Meta;
  customMetadata?: Record<string, string>;
  onlyIf?: Headers | { etagMatches?: string };
};
type RecordObject = { data: Buffer; etag: string; metadata: Meta };

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";
const bucketName = () => process.env.OPTIMA_GCS_BUCKET ?? "";
const local = () => process.env.OPTIMA_RUNTIME === "local" || !bucketName();

const STORE_KEY = "optima-records/v1/manifest.json";
const SHARDS = 32;
const INITIAL_TABLES = [
  "documents",
  "document_revisions",
  "audit_logs",
  "app_users",
  "document_sequences",
  "withholding_records",
];

function localPath(key: string) {
  if (
    !key ||
    key
      .split("/")
      .some((x) => !x || x === "." || x === ".." || !/^[a-zA-Z0-9._-]+$/.test(x))
  ) {
    throw Error("Invalid object name");
  }
  return join(resolve(process.env.OPTIMA_LOCAL_STORE ?? ".optima-local"), key);
}

function expose(item: RecordObject) {
  const bytes = new Uint8Array(item.data);
  return {
    etag: item.etag,
    httpMetadata: item.metadata,
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    }),
    json: async <T>() => JSON.parse(item.data.toString("utf8")) as T,
    text: async () => item.data.toString("utf8"),
    arrayBuffer: async () => bytes.buffer,
    writeHttpMetadata(headers: Headers) {
      if (item.metadata.contentType) {
        headers.set("Content-Type", item.metadata.contentType);
      }
    },
  };
}

function precondition(options?: Options): string | undefined {
  const only = options?.onlyIf;
  return only instanceof Headers
    ? only.get("if-none-match") === "*"
      ? "0"
      : undefined
    : only?.etagMatches;
}

async function readLocal(key: string): Promise<RecordObject | null> {
  try {
    const item = JSON.parse(await readFile(localPath(key), "utf8"));
    return { ...item, data: Buffer.from(item.data, "base64") };
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

async function writeLocal(key: string, data: Buffer, meta: Meta, check?: string) {
  const file = localPath(key);
  await mkdir(join(file, ".."), { recursive: true, mode: 0o700 });
  const lock = file + ".lock";
  for (let attempt = 0; ; attempt++) {
    try {
      await mkdir(lock, { mode: 0o700 });
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST" || attempt >= 200) throw e;
      await new Promise((r) => setTimeout(r, 25));
    }
  }
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    const current = await readLocal(key);
    if (check !== undefined && check !== (current?.etag ?? "0")) return null;
    const etag = randomUUID();
    await writeFile(
      temp,
      JSON.stringify({ etag, data: data.toString("base64"), metadata: meta }),
      { mode: 0o600 },
    );
    await rename(temp, file);
    return { etag };
  } finally {
    await unlink(temp).catch((e) => {
      if (!missing(e)) throw e;
    });
    await rmdir(lock).catch((e) => {
      if (!missing(e)) throw e;
    });
  }
}

async function ensureLocalManifest(): Promise<RecordObject | null> {
  const existing = await readLocal(STORE_KEY);
  if (existing || process.env.OPTIMA_LOCAL_AUTO_INIT === "0") {
    return existing;
  }
  const initialManifest = {
    format: "OPTIMA_R2_RECORDS_V1",
    revision: 1,
    commitId: randomUUID(),
    committedAt: Date.now(),
    tables: Object.fromEntries(INITIAL_TABLES.map((t) => [t, Array(SHARDS).fill(null)])),
    migration: {
      verified: true,
      platform: "local",
      initializedAt: new Date().toISOString(),
    },
  };
  await writeLocal(
    STORE_KEY,
    Buffer.from(JSON.stringify(initialManifest)),
    { contentType: "application/json" },
    "0",
  );
  return readLocal(STORE_KEY);
}

let token: { value: string; until: number } | undefined;
async function accessToken() {
  if (token && token.until > Date.now()) return token.value;
  const response = await fetch(
    "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
    {
      headers: { "Metadata-Flavor": "Google" },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    },
  );
  if (!response.ok) throw Error("Cloud Storage service identity unavailable");
  const result = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!result.access_token) throw Error("Cloud Storage service identity response invalid");
  token = {
    value: result.access_token,
    until: Date.now() + Math.max(0, (result.expires_in ?? 60) - 45) * 1000,
  };
  return token.value;
}

const endpoint = "https://storage.googleapis.com";
function objectPath(key?: string) {
  const bucket = bucketName();
  if (!bucket) throw Error("OPTIMA_GCS_BUCKET is required");
  return (
    "/storage/v1/b/" +
    encodeURIComponent(bucket) +
    "/o" +
    (key === undefined ? "" : "/" + encodeURIComponent(key))
  );
}

async function gcs(path: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  headers.set("Authorization", "Bearer " + (await accessToken()));
  return fetch(endpoint + path, {
    ...options,
    headers,
    cache: "no-store",
    signal: AbortSignal.timeout(25000),
  });
}

function assertOK(r: Response) {
  if (!r.ok) {
    throw Error(
      (r.status === 429
        ? "TooManyRequests"
        : r.status >= 500
          ? "ServiceUnavailable"
          : "Cloud Storage request failed") +
        ": " +
        r.status,
    );
  }
}

async function readGcs(key: string): Promise<RecordObject | null> {
  for (let i = 0; i < 4; i++) {
    const path = objectPath(key);
    const meta = await gcs(path);
    if (meta.status === 404) return null;
    assertOK(meta);
    const { generation, contentType } = (await meta.json()) as {
      generation: string;
      contentType?: string;
    };
    if (!/^\d+$/.test(generation)) throw Error("Invalid Cloud Storage generation");
    const bytes = await gcs(path + "?alt=media&generation=" + generation);
    if (bytes.status === 404 || bytes.status === 412) continue;
    assertOK(bytes);
    return {
      data: Buffer.from(await bytes.arrayBuffer()),
      etag: generation,
      metadata: { contentType },
    };
  }
  throw Error("ServiceUnavailable: object changed during read");
}

async function writeGcs(key: string, data: Buffer, options?: Options) {
  const check = precondition(options);
  const boundary = "optima_" + randomUUID();
  const type = options?.httpMetadata?.contentType ?? "application/octet-stream";
  const prefix = Buffer.from(
    "--" +
      boundary +
      "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" +
      JSON.stringify({ name: key, contentType: type, metadata: options?.customMetadata }) +
      "\r\n--" +
      boundary +
      "\r\nContent-Type: " +
      type +
      "\r\n\r\n",
  );
  const body = new Uint8Array(Buffer.concat([prefix, data, Buffer.from("\r\n--" + boundary + "--\r\n")]));
  const params = new URLSearchParams({ uploadType: "multipart" });
  if (check !== undefined) params.set("ifGenerationMatch", check);
  const result = await gcs("/upload" + objectPath() + "?" + params, {
    method: "POST",
    headers: { "Content-Type": "multipart/related; boundary=" + boundary },
    body,
  });
  if (result.status === 412) return null;
  assertOK(result);
  return { etag: ((await result.json()) as { generation: string }).generation };
}

async function listLocal(prefix: string, limit: number, cursor: string) {
  const root = resolve(process.env.OPTIMA_LOCAL_STORE ?? ".optima-local");
  const rows: string[] = [];
  async function walk(dir: string, relative: string) {
    let list;
    try {
      list = await readdir(dir, { withFileTypes: true });
    } catch (e) {
      if (missing(e)) return;
      throw e;
    }
    for (const entry of list) {
      const path = relative + entry.name;
      if (entry.isDirectory() && !entry.name.endsWith(".lock")) {
        await walk(join(dir, entry.name), path + "/");
      } else if (entry.isFile() && !entry.name.endsWith(".tmp") && path.startsWith(prefix) && path > cursor) {
        rows.push(path);
      }
    }
  }
  await walk(root, "");
  rows.sort();
  const objects = rows.slice(0, limit).map((key) => ({ key }));
  return { objects, truncated: rows.length > limit, cursor: objects.at(-1)?.key };
}

const BUCKET = {
  async get(key: string) {
    if (isFirestoreRecordStoreEnabled()) {
      const sigMatch = SIGNATURE_KEY_RE.exec(key);
      if (sigMatch) {
        const sig = await loadFirestoreSignature(sigMatch[1]);
        return sig
          ? expose({
              data: sig.data,
              etag: sig.etag,
              metadata: { contentType: sig.contentType },
            })
          : null;
      }
      const auditMatch = VIEW_AUDIT_KEY_RE.exec(key);
      if (auditMatch) {
        const doc = await fsGetDoc(`studio_view_audits/${auditMatch[1]}`);
        const row = doc ? decodeAuditRow(doc) : null;
        return row
          ? expose({
              data: Buffer.from(JSON.stringify(row), "utf8"),
              etag: doc?.updateTime || randomUUID(),
              metadata: { contentType: "application/json" },
            })
          : null;
      }
    }
    if (local()) {
      const obj = key === STORE_KEY ? await ensureLocalManifest() : await readLocal(key);
      return obj ? expose(obj) : null;
    }
    const obj = await readGcs(key);
    return obj ? expose(obj) : null;
  },
  async put(key: string, value: Uint8Array | ArrayBuffer | string, options?: Options) {
    const body =
      typeof value === "string"
        ? Buffer.from(value)
        : value instanceof ArrayBuffer
          ? Buffer.from(value)
          : Buffer.from(value);
    if (isFirestoreRecordStoreEnabled()) {
      const sigMatch = SIGNATURE_KEY_RE.exec(key);
      if (sigMatch) {
        await saveFirestoreSignature(
          sigMatch[1],
          body,
          options?.httpMetadata?.contentType ?? "image/png",
          options?.customMetadata?.uploadedBy ?? "",
        );
        return { etag: randomUUID() };
      }
      const auditMatch = VIEW_AUDIT_KEY_RE.exec(key);
      if (auditMatch) {
        const parsed = JSON.parse(body.toString("utf8")) as AuditRow;
        await saveFirestoreViewAudit(parsed);
        return { etag: randomUUID() };
      }
    }
    return local()
      ? writeLocal(key, body, options?.httpMetadata ?? {}, precondition(options))
      : writeGcs(key, body, options);
  },
  async delete(keys: string | string[]) {
    const list = typeof keys === "string" ? [keys] : keys;
    const remaining: string[] = [];
    if (isFirestoreRecordStoreEnabled()) {
      const auditIds: string[] = [];
      for (const key of list) {
        const auditMatch = VIEW_AUDIT_KEY_RE.exec(key);
        if (auditMatch) {
          auditIds.push(auditMatch[1]);
        } else {
          remaining.push(key);
        }
      }
      if (auditIds.length) {
        await deleteFirestoreViewAudits(auditIds);
      }
    } else {
      remaining.push(...list);
    }
    for (const key of remaining) {
      if (local()) {
        await unlink(localPath(key)).catch((e) => {
          if (!missing(e)) throw e;
        });
      } else {
        const r = await gcs(objectPath(key), { method: "DELETE" });
        if (r.status !== 404) assertOK(r);
      }
    }
  },
  async list({ prefix = "", limit = 1000, cursor = "" } = {}) {
    if (isFirestoreRecordStoreEnabled() && prefix === VIEW_AUDIT_PREFIX) {
      const result = await listFirestoreViewAudits(limit);
      return {
        objects: result.events.map((event) => ({ key: `${VIEW_AUDIT_PREFIX}${event.id}.json` })),
        truncated: result.truncated,
        cursor: undefined,
      };
    }
    if (local()) return listLocal(prefix, limit, cursor);
    const q = new URLSearchParams({
      prefix,
      maxResults: String(limit),
      fields: "items/name,nextPageToken",
    });
    if (cursor) q.set("pageToken", cursor);
    const r = await gcs(objectPath() + "?" + q);
    assertOK(r);
    const d = (await r.json()) as { items?: { name: string }[]; nextPageToken?: string };
    return {
      objects: (d.items ?? []).map((i) => ({ key: i.name })),
      truncated: !!d.nextPageToken,
      cursor: d.nextPageToken,
    };
  },
};

export const env = { BUCKET };
export function waitUntil(promise: Promise<unknown>) {
  try {
    after(() => promise.then(() => {}).catch(() => {}));
  } catch {
    promise.catch(() => {});
  }
}
