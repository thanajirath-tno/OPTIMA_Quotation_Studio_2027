import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { requireApiUser } from "../../../../lib/authorization";
import { isValidSameOriginRequest } from "../../../../lib/auth-session";
import {
  createDocumentPdf,
  type DocumentPdfAssets,
  type DocumentPdfPayload,
} from "../../../../lib/document-pdf";
import { env } from "../../../../port/runtime";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 3_000_000;
const MAX_SIGNATURE_BYTES = 2_000_000;
const SIGNATURE_KEY_PATTERN = /^[0-9a-f-]{36}$/;

let cachedStaticAssets: Promise<{
  thaiFont: Uint8Array;
  latinFont: Uint8Array;
  logoPng?: Uint8Array;
}> | null = null;

function loadStaticPdfAssets() {
  if (!cachedStaticAssets) {
    cachedStaticAssets = (async () => {
      const pub = join(process.cwd(), "public", "assets");
      const [thaiBuf, latinBuf, logoBuf] = await Promise.all([
        readFile(join(pub, "wht", "noto-thai.ttf")),
        readFile(join(pub, "wht", "noto-latin.ttf")),
        readFile(join(pub, "optima-logo.png")).catch(() => null),
      ]);
      return {
        thaiFont: new Uint8Array(thaiBuf),
        latinFont: new Uint8Array(latinBuf),
        logoPng: logoBuf ? new Uint8Array(logoBuf) : undefined,
      };
    })();
  }
  return cachedStaticAssets;
}

function detectImageMime(bytes: Uint8Array): "image/png" | "image/jpeg" | null {
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  return null;
}

async function resolveSignatureImage(
  signatureKey: unknown,
  signatureDataUrl: unknown,
): Promise<DocumentPdfAssets["signatureImage"]> {
  if (typeof signatureKey === "string" && SIGNATURE_KEY_PATTERN.test(signatureKey)) {
    try {
      const obj = await env.BUCKET.get(`signatures/${signatureKey}`);
      if (obj) {
        const bytes = new Uint8Array(await obj.arrayBuffer());
        if (bytes.byteLength > 0 && bytes.byteLength <= MAX_SIGNATURE_BYTES) {
          const mime = detectImageMime(bytes);
          if (mime) return { bytes, mime };
        }
      }
    } catch {
      // Fall through to optional inline data URL if bucket lookup fails
    }
  }

  if (typeof signatureDataUrl === "string" && signatureDataUrl.length <= 2_800_000) {
    const match = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/.exec(
      signatureDataUrl.trim(),
    );
    if (match) {
      const bytes = new Uint8Array(Buffer.from(match[2], "base64"));
      if (bytes.byteLength > 0 && bytes.byteLength <= MAX_SIGNATURE_BYTES) {
        const mime = detectImageMime(bytes);
        if (mime) return { bytes, mime };
      }
    }
  }

  return undefined;
}

function buildSafeFilename(payload: DocumentPdfPayload): string {
  const base = [
    String(payload.documentNo || payload.documentType || "OPTIMA-Document").trim(),
    String(payload.clientCompany || "").trim(),
  ]
    .filter(Boolean)
    .join(" - ")
    .replace(/[\\/:*?"<>|\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
  const asciiFallback =
    base.replace(/[^\x20-\x7E]/g, "").replace(/\s+/g, " ").trim() ||
    `${payload.documentType || "DOCUMENT"}.pdf`;
  const finalAscii = asciiFallback.toLowerCase().endsWith(".pdf")
    ? asciiFallback
    : `${asciiFallback}.pdf`;
  const utf8Name = base ? `${base}.pdf` : finalAscii;
  return `attachment; filename="${finalAscii.replace(/"/g, "")}"; filename*=UTF-8''${encodeURIComponent(utf8Name)}`;
}

export async function POST(request: Request) {
  if (!isValidSameOriginRequest(request)) {
    return Response.json(
      { error: "Invalid request origin" },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;

  const contentLength = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return Response.json(
      { error: "Document payload too large" },
      { status: 413, headers: { "Cache-Control": "no-store" } },
    );
  }

  let body: {
    mode?: unknown;
    document?: DocumentPdfPayload & { signatureKey?: unknown; signatureDataUrl?: unknown };
  };
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) {
      return Response.json(
        { error: "Document payload too large" },
        { status: 413, headers: { "Cache-Control": "no-store" } },
      );
    }
    body = JSON.parse(raw);
  } catch {
    return Response.json(
      { error: "Invalid JSON payload" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (!body || typeof body !== "object" || !body.document || typeof body.document !== "object") {
    return Response.json(
      { error: "Missing document payload" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const mode = body.mode === "fit" ? "fit" : "paginate";
  const docPayload = body.document;

  if (Array.isArray(docPayload.items) && docPayload.items.length > 300) {
    return Response.json(
      { error: "Too many document items" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const [staticAssets, signatureImage] = await Promise.all([
      loadStaticPdfAssets(),
      resolveSignatureImage(docPayload.signatureKey, docPayload.signatureDataUrl),
    ]);
    const pdfBytes = await createDocumentPdf(
      docPayload,
      { ...staticAssets, signatureImage },
      mode,
    );
    return new Response(Buffer.from(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": buildSafeFilename(docPayload),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("OPTIMA_DOCUMENT_PDF_FAILED", error);
    return Response.json(
      { error: "Unable to generate PDF document. Please retry." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
