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
      export { getChatGPTUser } from './app/chatgpt-auth';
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
const { getChatGPTUser, signInGET, signOutGET } = await import(bundlePath);

test("Preview login screen: shows Local Admin entry and collapsed optional email switcher without ChatGPT", () => {
  const html = renderToStaticMarkup(
    createElement(StudioLogin, {
      signInPath: "/signin-with-chatgpt?return_to=%2F",
      localMode: true,
    }),
  );
  assert.match(html, /เข้าสู่ระบบเป็น Local Admin/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /<input/);
  assert.match(html, /signin-with-chatgpt\?return_to=%2F/);
  assert.match(html, /target="_top"/);
  assert.doesNotMatch(html, /ChatGPT|Google Sign-In/);
});

test("Preview skip-login: returns Local Admin when IAP is unset and supports email switch cookies", async () => {
  const prevAudience = process.env.OPTIMA_IAP_AUDIENCE;
  const prevSignedOut = process.env.OPTIMA_LOCAL_SIGNED_OUT;
  delete process.env.OPTIMA_IAP_AUDIENCE;
  delete process.env.OPTIMA_LOCAL_SIGNED_OUT;
  try {
    const user = await getChatGPTUser();
    assert.equal(user?.displayName, "OPTIMA Local Admin");

    const inRes = await signInGET(
      new Request(
        "http://0.0.0.0:3000/signin-with-chatgpt?return_to=%2F&email=Staff%40Optima-Training.com",
        { headers: { "x-forwarded-proto": "https" } },
      ),
    );
    assert.equal(inRes.status, 302);
    assert.equal(inRes.headers.get("location"), "/");
    const inCookies = inRes.headers.getSetCookie().join("\n");
    assert.match(inCookies, /optima_local_signed_out=;/);
    assert.match(inCookies, /optima_local_email=staff%40optima-training\.com/);
    assert.match(inCookies, /SameSite=none/i);
    assert.match(inCookies, /Secure/i);

    const outRes = await signOutGET(
      new Request("http://127.0.0.1:3000/signout-with-chatgpt?return_to=%2F"),
    );
    assert.equal(outRes.status, 302);
    assert.equal(outRes.headers.get("location"), "/");
    const outCookies = outRes.headers.getSetCookie().join("\n");
    assert.match(outCookies, /optima_local_signed_out=1/);
    assert.match(outCookies, /optima_local_email=;/);
  } finally {
    if (prevAudience === undefined) delete process.env.OPTIMA_IAP_AUDIENCE;
    else process.env.OPTIMA_IAP_AUDIENCE = prevAudience;
    if (prevSignedOut === undefined) delete process.env.OPTIMA_LOCAL_SIGNED_OUT;
    else process.env.OPTIMA_LOCAL_SIGNED_OUT = prevSignedOut;
  }
});
