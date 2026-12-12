import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { build } from "esbuild";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import StudioLogin from "../app/studio-login";

const bundled = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      export { getChatGPTUser, getSessionAuthResult } from './app/chatgpt-auth';
      export { GET as signInGET } from './app/signin-with-chatgpt/route';
      export { GET as signOutGET } from './app/signout-with-chatgpt/route';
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
                    this.cookies = {
                      set: (name, value, opts = {}) => {
                        const parts = [name + '=' + encodeURIComponent(value)];
                        if (opts.path) parts.push('Path=' + opts.path);
                        if (opts.maxAge !== undefined) parts.push('Max-Age=' + opts.maxAge);
                        if (opts.httpOnly) parts.push('HttpOnly');
                        if (opts.secure) parts.push('Secure');
                        if (opts.sameSite) parts.push('SameSite=' + opts.sameSite);
                        this.headers.append('Set-Cookie', parts.join('; '));
                      }
                    };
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
const bundlePath = resolve(".sites-runtime/tests/local-auth-routes.mjs");
await writeFile(bundlePath, bundled.outputFiles[0].text);
const { getChatGPTUser, getSessionAuthResult, signInGET, signOutGET } = await import(bundlePath);

test("Login UI: renders Google/Gmail-only sign-in with unconfigured notice and zero email/password or self-signup controls", () => {
  const html = renderToStaticMarkup(
    createElement(StudioLogin, { providerConfigured: false }),
  );
  assert.doesNotMatch(html, /type="email"/);
  assert.doesNotMatch(html, /type="password"/);
  assert.doesNotMatch(html, /ลืมรหัสผ่าน/);
  assert.match(html, /เข้าสู่ระบบด้วย Google/);
  assert.match(html, /@optima-training\.com/);
  assert.match(html, /ยังไม่ได้ตั้งค่า/);
  assert.match(html, /disabled=""/);
  assert.doesNotMatch(html, /ChatGPT|Local Admin|สมัครสมาชิกเอง\s*<\/button>|OTP/);
});

test("No Preview dev bypass: unauthenticated visitors receive null user and legacy signin route never issues local bypass cookies", async () => {
  const prevAudience = process.env.OPTIMA_IAP_AUDIENCE;
  const prevTrust = process.env.OPTIMA_TRUST_OAI_HEADERS;
  delete process.env.OPTIMA_IAP_AUDIENCE;
  delete process.env.OPTIMA_TRUST_OAI_HEADERS;
  try {
    const auth = await getSessionAuthResult();
    assert.equal(auth.status, "unauthenticated");
    const user = await getChatGPTUser();
    assert.equal(user, null);

    const inRes = await signInGET(
      new Request(
        "http://0.0.0.0:3000/signin-with-chatgpt?return_to=%2F&email=admin%40optima-training.com",
        { headers: { "x-forwarded-proto": "https" } },
      ),
    );
    assert.equal(inRes.status, 302);
    assert.equal(inRes.headers.get("location"), "/");
    const inCookies = inRes.headers.getSetCookie().join("\n");
    assert.doesNotMatch(inCookies, /optima_local_email=admin/);
    assert.doesNotMatch(inCookies, /optima_session=[^;]+/);

    const outRes = await signOutGET(
      new Request("http://127.0.0.1:3000/signout-with-chatgpt?return_to=%2F"),
    );
    assert.equal(outRes.status, 302);
    assert.equal(outRes.headers.get("location"), "/");
    const outCookies = outRes.headers.getSetCookie().join("\n");
    assert.match(outCookies, /optima_session=;.*Max-Age=0/);
  } finally {
    if (prevAudience === undefined) delete process.env.OPTIMA_IAP_AUDIENCE;
    else process.env.OPTIMA_IAP_AUDIENCE = prevAudience;
    if (prevTrust === undefined) delete process.env.OPTIMA_TRUST_OAI_HEADERS;
    else process.env.OPTIMA_TRUST_OAI_HEADERS = prevTrust;
  }
});
