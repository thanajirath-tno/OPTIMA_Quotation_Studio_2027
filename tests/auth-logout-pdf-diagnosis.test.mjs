import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { PDFDocument } from "pdf-lib";
import StudioLogin from "../app/studio-login";
import { createDocumentPdf } from "../lib/document-pdf";

const bundled = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      export { POST as logoutPOST } from './app/api/auth/logout/route';
      export { GET as signOutGET } from './app/signout-with-chatgpt/route';
      export { POST as documentPdfPOST } from './app/api/documents/pdf/route';
      export { isHttpsRequest, extractCookieValue } from './lib/auth-session';
    `,
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
  packages: "external",
  plugins: [
    {
      name: "stub-next-modules",
      setup(b) {
        b.onResolve({ filter: /^next\/(server|headers|navigation)$/ }, (args) => ({
          path: args.path,
          namespace: "next-stub",
        }));
        b.onLoad({ filter: /.*/, namespace: "next-stub" }, (args) => {
          if (args.path === "next/server") {
            return {
              loader: "js",
              contents: `
                export const after = () => {};
                export class NextResponse extends Response {
                  constructor(body, init) {
                    super(body, init);
                    const cookieMap = new Map();
                    this.cookies = {
                      set: (name, value, opts = {}) => {
                        const parts = [name + '=' + encodeURIComponent(value)];
                        if (opts.path) parts.push('Path=' + opts.path);
                        if (opts.maxAge !== undefined) parts.push('Max-Age=' + opts.maxAge);
                        if (opts.httpOnly) parts.push('HttpOnly');
                        if (opts.secure) parts.push('Secure');
                        if (opts.sameSite) parts.push('SameSite=' + opts.sameSite);
                        if (opts.partitioned) parts.push('Partitioned');
                        cookieMap.set(name, parts.join('; '));
                        this.headers.delete('Set-Cookie');
                        for (const headerVal of cookieMap.values()) {
                          this.headers.append('Set-Cookie', headerVal);
                        }
                      }
                    };
                  }
                  static json(data, init = {}) {
                    const headers = new Headers(init.headers || {});
                    headers.set('Content-Type', 'application/json');
                    return new NextResponse(JSON.stringify(data), { ...init, headers });
                  }
                }
              `,
            };
          }
          return {
            loader: "js",
            contents: `export const headers = async () => new Headers(); export const cookies = async () => new Map(); export const redirect = () => {};`,
          };
        });
      },
    },
  ],
});

await mkdir(".sites-runtime/tests", { recursive: true });
const bundlePath = resolve(".sites-runtime/tests/auth-logout-pdf-diagnosis.mjs");
await writeFile(bundlePath, bundled.outputFiles[0].text);
const { logoutPOST, signOutGET, documentPdfPOST, isHttpsRequest, extractCookieValue } =
  await import(bundlePath);

test("Google-only Login UI renders Gmail/Google button and no email/password or reset forms", () => {
  const html = renderToStaticMarkup(createElement(StudioLogin, { providerConfigured: true }));
  assert.match(html, /data-testid="google-signin-button"/);
  assert.match(html, /เข้าสู่ระบบด้วย Google \(Gmail\)/);
  assert.doesNotMatch(html, /type="email"/);
  assert.doesNotMatch(html, /type="password"/);
  assert.doesNotMatch(html, /ลืมรหัสผ่าน/);
  assert.doesNotMatch(html, /disabled=""/);
});

test("Logout clears Partitioned, SameSite=None, and SameSite=Lax cookies even on proxied GET without Origin", async () => {
  const proxiedGet = new Request("http://0.0.0.0:3000/signout-with-chatgpt?return_to=%2F", {
    headers: {
      referer: "https://example.run.app/",
      "x-forwarded-proto": "http",
      "x-forwarded-host": "example.run.app",
    },
  });
  assert.equal(isHttpsRequest(proxiedGet), true);
  assert.equal(extractCookieValue("foo=1; optima_session=abc.123; bar=2", "optima_session"), "abc.123");

  const getRes = await signOutGET(proxiedGet);
  assert.equal(getRes.status, 302);
  assert.equal(getRes.headers.get("location"), "/");
  const getCookies = getRes.headers.getSetCookie().join("\n");
  assert.match(getCookies, /optima_session=;.*Max-Age=0;.*Secure; SameSite=None; Partitioned/);
  assert.match(getCookies, /optima_session=;.*Max-Age=0;.*Secure; SameSite=None(?:\n|$)/);
  assert.match(getCookies, /optima_session=;.*Max-Age=0;.*SameSite=Lax/);

  const postRes = await logoutPOST(
    new Request("https://example.run.app/api/auth/logout", {
      method: "POST",
      headers: {
        origin: "https://example.run.app",
        host: "example.run.app",
      },
    }),
  );
  assert.equal(postRes.status, 200);
  const postCookies = postRes.headers.getSetCookie().join("\n");
  assert.match(postCookies, /optima_session=;.*Max-Age=0;.*Partitioned/);

  const crossOriginPost = await logoutPOST(
    new Request("https://example.run.app/api/auth/logout", {
      method: "POST",
      headers: {
        origin: "https://evil.example.com",
        host: "example.run.app",
      },
    }),
  );
  assert.equal(crossOriginPost.status, 403);
});

test("Document PDF API enforces origin and authentication guards", async () => {
  const crossOrigin = await documentPdfPOST(
    new Request("https://example.run.app/api/documents/pdf", {
      method: "POST",
      headers: {
        origin: "https://evil.example.com",
        host: "example.run.app",
        "content-type": "application/json",
      },
      body: JSON.stringify({ mode: "fit", document: {} }),
    }),
  );
  assert.equal(crossOrigin.status, 403);

  const unauth = await documentPdfPOST(
    new Request("http://127.0.0.1:3000/api/documents/pdf", {
      method: "POST",
      headers: {
        origin: "http://127.0.0.1:3000",
        host: "127.0.0.1:3000",
        "content-type": "application/json",
      },
      body: JSON.stringify({ mode: "fit", document: {} }),
    }),
  );
  assert.equal(unauth.status, 401);
});

test("createDocumentPdf renders valid Thai+English A4 PDFs for Fit (1 page) and Paginate (multi-page)", async () => {
  const pub = join(process.cwd(), "public", "assets");
  const [thaiFont, latinFont, logoPng] = await Promise.all([
    readFile(join(pub, "wht", "noto-thai.ttf")).then((b) => new Uint8Array(b)),
    readFile(join(pub, "wht", "noto-latin.ttf")).then((b) => new Uint8Array(b)),
    readFile(join(pub, "optima-logo.png")).then((b) => new Uint8Array(b)),
  ]);

  const longItems = Array.from({ length: 24 }, (_, idx) => ({
    id: `item-${idx + 1}`,
    description: `หลักสูตรพัฒนาผู้นำ รุ่นที่ ${idx + 1} (Executive Leadership Program)`,
    details: "อบรมเชิงปฏิบัติการ 2 วัน พร้อมเอกสารประกอบและแบบประเมินหลังการอบรม",
    qty: 2,
    unit: "วัน",
    unitPrice: 45000,
    discount: idx % 2 === 0 ? 5 : 0,
    mode: "QUANTITY",
  }));

  const payload = {
    lang: "th",
    documentType: "INVOICE",
    documentNo: "INV-202612-001",
    issueDate: "2026-12-11",
    dueDate: "2026-12-25",
    currency: "THB",
    clientCompany: "บริษัท ตัวอย่าง จำกัด (มหาชน)",
    clientAddress: "123 ถนนสุขุมวิท แขวงคลองเตย กรุงเทพฯ 10110",
    clientTaxId: "0107542000011",
    contactName: "คุณสมชาย ใจดี",
    contactPhone: "02-123-4567",
    issuerName: "ธนจิรัตน์ ออพติม่า",
    issuerEmail: "thanajirath@optima-training.com",
    showProgramTitle: true,
    programTitle: "Executive Coaching & Leadership Excellence 2026",
    items: longItems,
    priceMode: "EXCLUDE",
    vatRate: 7,
    documentDiscount: 5000,
    withholdingTaxRate: 3,
    showDiscount: true,
    paymentTerms: "- ชำระภายใน 14 วันหลังจากได้รับใบแจ้งหนี้",
    notes: "กรุณาส่งหลักฐานการโอนเงินมาที่บัญชีบริษัท",
    optimaSignatoryName: "ธนจิรัตน์",
    optimaSignatoryPosition: "Managing Director",
  };

  const fitBytes = await createDocumentPdf(payload, { thaiFont, latinFont, logoPng }, "fit");
  assert.equal(Buffer.from(fitBytes.slice(0, 5)).toString("ascii"), "%PDF-");
  const fitDoc = await PDFDocument.load(fitBytes);
  assert.equal(fitDoc.getPageCount(), 1, "Fit mode must produce exactly 1 A4 page");

  const paginateBytes = await createDocumentPdf(
    payload,
    { thaiFont, latinFont, logoPng },
    "paginate",
  );
  assert.equal(Buffer.from(paginateBytes.slice(0, 5)).toString("ascii"), "%PDF-");
  const paginateDoc = await PDFDocument.load(paginateBytes);
  assert.ok(
    paginateDoc.getPageCount() >= 2,
    `Paginate mode with 24 items should span multiple pages (got ${paginateDoc.getPageCount()})`,
  );
});
