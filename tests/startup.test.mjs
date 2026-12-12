import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { withStartupDeadline } from '../lib/startup';

const bundled = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: "export {default as Home} from './app/page';export {default as Loading} from './app/loading';",
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  jsx: 'automatic',
  plugins: [
    {
      name: 'isolated-startup',
      setup(b) {
        b.onResolve(
          { filter: /^(\.\/chatgpt-auth|\.\.\/lib\/authorization|\.\.\/lib\/auth-provider|\.\.\/lib\/auth-session|\.\.\/db|\.\/workspace)$/ },
          (a) => ({ path: a.path, namespace: 'startup' }),
        );
        b.onLoad({ filter: /.*/, namespace: 'startup' }, (a) => ({
          contents: a.path.includes('chatgpt-auth')
            ? "export const getSessionAuthResult=async()=>globalThis.startupQA.revoked?{status:'revoked_by_admin',authMethod:'session',user:globalThis.startupQA.user}:globalThis.startupQA.user?{status:'authenticated',authMethod:'session',user:globalThis.startupQA.user}:{status:'unauthenticated'};export const getChatGPTUser=async()=>globalThis.startupQA.user;export const chatGPTSignInPath=p=>'/signin-with-chatgpt?return_to='+encodeURIComponent(p);export const chatGPTSignOutPath=p=>'/signout-with-chatgpt?return_to='+encodeURIComponent(p);"
            : a.path.includes('authorization')
              ? "export const accessRole=async()=>globalThis.startupQA.role;export const isSuperAdminEmail=(e)=>String(e||'').toLowerCase()==='thanajirath@optima-training.com';"
              : a.path.includes('auth-provider')
                ? "export const isPasswordAuthConfigured=()=>Boolean(globalThis.startupQA.configured);"
                : a.path.includes('auth-session')
                  ? "export const getSessionFirebaseIdToken=async()=>globalThis.startupQA.user?'qa-firebase-token':undefined;"
                  : a.path === '../db'
                    ? "export async function storageReady(){globalThis.startupQA.calls++;if(globalThis.startupQA.fail)throw Error('QA storage unavailable');return globalThis.startupQA.ready;}"
                    : "import{jsx}from'react/jsx-runtime';export default function Workspace(){return jsx('div',{children:'QA WORKSPACE'});}",
          loader: 'js',
          resolveDir: process.cwd(),
        }));
      },
    },
  ],
});

await mkdir('.sites-runtime/tests', { recursive: true });
const path = resolve('.sites-runtime/tests/startup-entry.mjs');
await writeFile(path, bundled.outputFiles[0].text);
const { Home, Loading } = await import(path);

const context = (extra = {}) =>
  (globalThis.startupQA = {
    user: { email: 'qa@optima-training.com', displayName: 'QA' },
    role: 'USER',
    ready: true,
    configured: false,
    revoked: false,
    calls: 0,
    ...extra,
  });

test('Startup: signed-out visitors see OPTIMA Google/Gmail login without reading record storage', async () => {
  const state = context({ user: null, fail: true, configured: false });
  const html = renderToStaticMarkup(await Home());
  assert.doesNotMatch(html, /type="email"/);
  assert.doesNotMatch(html, /type="password"/);
  assert.match(html, /เข้าสู่ระบบด้วย Google/);
  assert.match(html, /@optima-training\.com/);
  assert.match(html, /ยังไม่ได้ตั้งค่า/);
  assert.doesNotMatch(html, /ChatGPT|Local Admin|QA WORKSPACE/);
  assert.equal(state.calls, 0);
});

test('Startup: revoked sessions are blocked with a sign-out gate and cannot enter Workspace', async () => {
  const state = context({ revoked: true, calls: 0 });
  const html = renderToStaticMarkup(await Home());
  assert.doesNotMatch(html, /QA WORKSPACE/);
  assert.match(html, /signout-with-chatgpt/);
  assert.equal(state.calls, 0);
});

test('Startup: authorized users open Workspace through the lightweight manifest check', async () => {
  const state = context();
  assert.match(renderToStaticMarkup(await Home()), /QA WORKSPACE/);
  assert.equal(state.calls, 1);
});

test('Startup: unenrolled identities remain denied and can sign out at top level', async () => {
  context({ role: null });
  const html = renderToStaticMarkup(await Home());
  assert.doesNotMatch(html, /QA WORKSPACE/);
  assert.match(html, /qa@optima-training\.com/);
  assert.match(html, /signout-with-chatgpt/);
  assert.match(html, /target="_top"/);
});

test('Startup: unverified storage shows a visible protected state instead of Workspace', async () => {
  context({ ready: false });
  const html = renderToStaticMarkup(await Home());
  assert.match(html, /saves are paused/);
  assert.doesNotMatch(html, /QA WORKSPACE/);
});

test('Startup: storage exceptions show a retry screen instead of an empty page', async () => {
  context({ fail: true });
  const html = renderToStaticMarkup(await Home());
  assert.match(html, /temporarily unavailable/);
  assert.match(html, /Retry/);
  assert.doesNotMatch(html, /QA WORKSPACE/);
});

test('Startup: the server suspense fallback includes branding and an announced loading message', () => {
  const html = renderToStaticMarkup(Loading());
  assert.match(html, /OPTIMA/);
  assert.match(html, /role="status"/);
  assert.match(html, /aria-busy="true"/);
});

test('Startup: deadline resolves fast reads and bounds a stalled read', async () => {
  assert.equal(await withStartupDeadline(Promise.resolve('ready'), 10), 'ready');
  await assert.rejects(withStartupDeadline(new Promise(() => {}), 5), /timed out/);
});
