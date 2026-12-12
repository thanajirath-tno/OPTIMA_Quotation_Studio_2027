import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const perEnv = `
import { AsyncLocalStorage } from 'node:async_hooks';
export const storeCtx = new AsyncLocalStorage();
const orig = await import('./port/runtime.ts');
const patchEnv = (fn) => async (...args) => {
  const dir = storeCtx.getStore();
  const prevStore = process.env.OPTIMA_LOCAL_STORE;
  const prevAuto = process.env.OPTIMA_LOCAL_AUTO_INIT;
  const prevRuntime = process.env.OPTIMA_RUNTIME;
  if (dir) {
    process.env.OPTIMA_LOCAL_STORE = dir;
    process.env.OPTIMA_LOCAL_AUTO_INIT = '0';
    process.env.OPTIMA_RUNTIME = 'local';
  }
  try {
    return await fn(...args);
  } finally {
    if (prevStore === undefined) delete process.env.OPTIMA_LOCAL_STORE;
    else process.env.OPTIMA_LOCAL_STORE = prevStore;
    if (prevAuto === undefined) delete process.env.OPTIMA_LOCAL_AUTO_INIT;
    else process.env.OPTIMA_LOCAL_AUTO_INIT = prevAuto;
    if (prevRuntime === undefined) delete process.env.OPTIMA_RUNTIME;
    else process.env.OPTIMA_RUNTIME = prevRuntime;
  }
};
export const waitUntil = (p) => orig.waitUntil(p);
export const env = {
  BUCKET: new Proxy(orig.env.BUCKET, {
    get(bucket, method) {
      const value = bucket[method];
      return typeof value === 'function' ? patchEnv(value.bind(bucket)) : value;
    },
  }),
};
`;

const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      import { storeCtx } from 'qa-runtime';
      import { reqCtx } from 'qa-headers';
      import * as loginRoute from './app/api/auth/login/route';
      import * as logoutRoute from './app/api/auth/logout/route';
      import * as forgotRoute from './app/api/auth/forgot-password/route';
      import * as resetRoute from './app/api/auth/reset-password/route';
      import * as sessionRoute from './app/api/auth/session/route';
      import * as usersRoute from './app/api/users/route';
      import * as inviteRoute from './app/api/users/invite/route';
      import * as docsRoute from './app/api/documents/route';
      import * as settingsRoute from './app/api/settings/route';
      import * as profileRoute from './app/api/profile/route';
      import * as whtRoute from './app/api/withholding/route';
      import {
        isHttpsRequest,
        isValidSameOriginRequest,
        resolvePublicAppOrigin,
        sessionCookieOptions,
      } from './lib/auth-session';
      import { setAuthProviderForTests } from './lib/auth-provider';
      import { clearRateLimitsForTests } from './lib/rate-limit';
      import { initializeRecords, getDb, storageHandler } from './db';
      import { appUsers } from './db/schema';

      export const api = {
        storeCtx,
        reqCtx,
        loginRoute,
        logoutRoute,
        forgotRoute,
        resetRoute,
        sessionRoute,
        usersRoute,
        inviteRoute,
        docsRoute,
        settingsRoute,
        profileRoute,
        whtRoute,
        isHttpsRequest,
        isValidSameOriginRequest,
        resolvePublicAppOrigin,
        sessionCookieOptions,
        setAuthProviderForTests,
        clearRateLimitsForTests,
        initializeRecords,
        storageHandler,
        getDb,
        appUsers,
      };
    `,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  write: false,
  plugins: [
    {
      name: 'qa-env-plugin',
      setup(b) {
        b.onResolve({ filter: /^qa-runtime$/ }, () => ({ path: 'qa-runtime', namespace: 'qa' }));
        b.onResolve({ filter: /^qa-headers$/ }, () => ({ path: 'qa-headers', namespace: 'qa' }));
        b.onResolve({ filter: /^\.\.?\/.*port\/runtime(\.ts)?$/ }, (args) =>
          args.importer === 'qa-runtime' ? undefined : { path: 'qa-runtime', namespace: 'qa' },
        );
        b.onResolve({ filter: /^next\/headers$/ }, () => ({ path: 'qa-headers', namespace: 'qa' }));
        b.onResolve({ filter: /^next\/server$/ }, () => ({ path: 'qa-next-server', namespace: 'qa' }));
        b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'qa-next-nav', namespace: 'qa' }));

        b.onLoad({ filter: /^qa-runtime$/, namespace: 'qa' }, () => ({
          contents: perEnv,
          resolveDir: process.cwd(),
          loader: 'ts',
        }));
        b.onLoad({ filter: /^qa-headers$/, namespace: 'qa' }, () => ({
          contents: `
            import { AsyncLocalStorage } from 'node:async_hooks';
            export const reqCtx = new AsyncLocalStorage();
            function parseCookieHeader(raw) {
              const map = new Map();
              if (!raw) return map;
              for (const part of raw.split(';')) {
                const idx = part.indexOf('=');
                if (idx <= 0) continue;
                map.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
              }
              return map;
            }
            export async function headers() {
              return new Headers(reqCtx.getStore()?.headers ?? {});
            }
            export async function cookies() {
              const raw = new Headers(reqCtx.getStore()?.headers ?? {}).get('cookie') ?? '';
              const map = parseCookieHeader(raw);
              return {
                get(name) {
                  return map.has(name) ? { name, value: map.get(name) } : undefined;
                },
              };
            }
          `,
          loader: 'js',
        }));
        b.onLoad({ filter: /^qa-next-server$/, namespace: 'qa' }, () => ({
          contents: `
            export function after(fn) {
              if (typeof fn === 'function') fn();
            }
            export class NextResponse extends Response {
              constructor(body, init) {
                super(body, init);
                const self = this;
                this.cookies = {
                  set(name, value, opts = {}) {
                    const parts = [name + '=' + value];
                    if (opts.path) parts.push('Path=' + opts.path);
                    if (typeof opts.maxAge === 'number') parts.push('Max-Age=' + opts.maxAge);
                    if (opts.httpOnly) parts.push('HttpOnly');
                    if (opts.secure) parts.push('Secure');
                    if (opts.sameSite) {
                      const s = String(opts.sameSite);
                      parts.push('SameSite=' + s[0].toUpperCase() + s.slice(1).toLowerCase());
                    }
                    if (opts.partitioned) parts.push('Partitioned');
                    self.headers.append('Set-Cookie', parts.join('; '));
                  },
                };
              }
              static json(data, init = {}) {
                const headers = new Headers(init.headers ?? {});
                if (!headers.has('content-type')) headers.set('content-type', 'application/json');
                return new NextResponse(JSON.stringify(data), { ...init, headers });
              }
            }
          `,
          loader: 'js',
        }));
        b.onLoad({ filter: /^qa-next-nav$/, namespace: 'qa' }, () => ({
          contents: `export function redirect(url) { throw new Error('REDIRECT:' + url); }`,
          loader: 'js',
        }));
      },
    },
  ],
});

const { api } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
);

const SUPER_ADMIN = 'thanajirath@optima-training.com';
const PUBLIC_URL = 'https://ais-pre-dbavu4ymqn27kvpgcxo5ed-85884111659.asia-east1.run.app';

function extractCookie(res, name = 'optima_session') {
  const values =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [res.headers.get('set-cookie')].filter(Boolean);
  for (const header of values) {
    const first = header.split(';')[0] ?? '';
    const idx = first.indexOf('=');
    if (idx > 0 && first.slice(0, idx).trim() === name) {
      return first.slice(idx + 1).trim();
    }
  }
  return '';
}

async function runWithEnv(dir, fn) {
  const prevSecret = process.env.OPTIMA_AUTH_SESSION_SECRET;
  const prevBootstrap = process.env.OPTIMA_BOOTSTRAP_EMAIL;
  const prevTrust = process.env.OPTIMA_TRUST_OAI_HEADERS;
  const prevAppUrl = process.env.APP_URL;
  const prevStore = process.env.OPTIMA_LOCAL_STORE;
  const prevAuto = process.env.OPTIMA_LOCAL_AUTO_INIT;
  const prevRuntime = process.env.OPTIMA_RUNTIME;
  process.env.OPTIMA_AUTH_SESSION_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef';
  process.env.OPTIMA_BOOTSTRAP_EMAIL = SUPER_ADMIN;
  process.env.OPTIMA_TRUST_OAI_HEADERS = '0';
  process.env.APP_URL = PUBLIC_URL;
  process.env.OPTIMA_LOCAL_STORE = dir;
  process.env.OPTIMA_LOCAL_AUTO_INIT = '0';
  process.env.OPTIMA_RUNTIME = 'local';
  api.clearRateLimitsForTests();
  try {
    return await api.storeCtx.run(dir, async () => {
      const initHandler = api.storageHandler(async () => {
        await api.initializeRecords({}, { verified: true });
        return Response.json({ ok: true });
      });
      const initRes = await initHandler(
        new Request('http://localhost:3000/__qa/init', { method: 'POST' }),
      );
      assert.equal(initRes.status, 200);
      return fn();
    });
  } finally {
    api.setAuthProviderForTests(null);
    api.clearRateLimitsForTests();
    if (prevSecret === undefined) delete process.env.OPTIMA_AUTH_SESSION_SECRET;
    else process.env.OPTIMA_AUTH_SESSION_SECRET = prevSecret;
    if (prevBootstrap === undefined) delete process.env.OPTIMA_BOOTSTRAP_EMAIL;
    else process.env.OPTIMA_BOOTSTRAP_EMAIL = prevBootstrap;
    if (prevTrust === undefined) delete process.env.OPTIMA_TRUST_OAI_HEADERS;
    else process.env.OPTIMA_TRUST_OAI_HEADERS = prevTrust;
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    if (prevStore === undefined) delete process.env.OPTIMA_LOCAL_STORE;
    else process.env.OPTIMA_LOCAL_STORE = prevStore;
    if (prevAuto === undefined) delete process.env.OPTIMA_LOCAL_AUTO_INIT;
    else process.env.OPTIMA_LOCAL_AUTO_INIT = prevAuto;
    if (prevRuntime === undefined) delete process.env.OPTIMA_RUNTIME;
    else process.env.OPTIMA_RUNTIME = prevRuntime;
  }
}

async function invoke(routeHandler, path, { method = 'GET', body, cookie, headers = {} } = {}) {
  const reqHeaders = new Headers(headers);
  if (cookie) reqHeaders.set('cookie', `optima_session=${cookie}`);
  if (body !== undefined && !reqHeaders.has('content-type')) {
    reqHeaders.set('content-type', 'application/json');
  }
  const req = new Request(`http://localhost:3000${path}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return api.reqCtx.run({ headers: reqHeaders }, () => routeHandler(req));
}

test('Proxy origin validation, HTTPS iframe cookies, and /?passwordReset=1 continueUrl', () => {
  const prevAppUrl = process.env.APP_URL;
  process.env.APP_URL = PUBLIC_URL;
  try {
    // 1. Proxied iframe POST where Host is localhost:3000 but Origin is Cloud Run & Sec-Fetch-Site is same-origin
    const proxiedReq = new Request('http://localhost:3000/api/auth/login', {
      method: 'POST',
      headers: {
        host: 'localhost:3000',
        origin: PUBLIC_URL,
        'sec-fetch-site': 'same-origin',
      },
    });
    assert.equal(api.isValidSameOriginRequest(proxiedReq), true);
    assert.equal(api.isHttpsRequest(proxiedReq), true);
    const cookieOpts = api.sessionCookieOptions(proxiedReq, 3600);
    assert.equal(cookieOpts.secure, true);
    assert.equal(cookieOpts.sameSite, 'none');
    assert.equal(cookieOpts.partitioned, true);
    assert.equal(api.resolvePublicAppOrigin(proxiedReq), PUBLIC_URL);

    // 2. Cross-site attacker origin must still be rejected
    const crossSiteReq = new Request('http://localhost:3000/api/auth/login', {
      method: 'POST',
      headers: {
        host: 'localhost:3000',
        origin: 'https://evil.example',
        'sec-fetch-site': 'cross-site',
      },
    });
    assert.equal(api.isValidSameOriginRequest(crossSiteReq), false);
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
  }
});

test('Super Admin thanajirath@optima-training.com full auth, UID relink, reset continueUrl, users, documents & workspace APIs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'optima-super-admin-test-'));
  let capturedResetContinueUrl = '';
  let simulateRateLimited = false;

  try {
    await runWithEnv(dir, async () => {
      // Seed a stale legacy authProviderUid for Super Admin to prove UID relinking never locks out Super Admin
      const seedHandler = api.storageHandler(async () => {
        await api.getDb().insert(api.appUsers).values({
          email: SUPER_ADMIN,
          role: 'ADMIN',
          active: true,
          authProviderUid: 'stale-old-uid-999',
          updatedAt: new Date().toISOString(),
        });
        return Response.json({ ok: true });
      });
      await seedHandler(new Request('http://localhost:3000/__qa/seed', { method: 'POST' }));

      api.setAuthProviderForTests({
        isConfigured: () => true,
        async signInWithPassword(email, password) {
          if (simulateRateLimited) {
            return { ok: false, code: 'RATE_LIMITED' };
          }
          if (email === SUPER_ADMIN && password === 'OptimaSuper2027!') {
            return {
              ok: true,
              uid: 'fresh-firebase-uid-thanajirath',
              email: SUPER_ADMIN,
              displayName: 'Thanajirath',
            };
          }
          return { ok: false, code: 'INVALID_CREDENTIALS' };
        },
        async sendPasswordResetLink(email, continueUrl) {
          capturedResetContinueUrl = continueUrl ?? '';
          return { ok: true };
        },
        async verifyPasswordResetCode() {
          return { ok: false, code: 'EXPIRED_OR_INVALID' };
        },
        async confirmPasswordReset() {
          return { ok: false, code: 'EXPIRED_OR_INVALID' };
        },
        async ensureUserAndSendInvite(email) {
          return { ok: true, uid: `uid-${email}`, created: true };
        },
      });

      // 1. Provider RATE_LIMITED maps to HTTP 429 (not 401 wrong password)
      simulateRateLimited = true;
      const rlRes = await invoke(api.loginRoute.POST, '/api/auth/login', {
        method: 'POST',
        headers: { origin: PUBLIC_URL, 'sec-fetch-site': 'same-origin' },
        body: { email: SUPER_ADMIN, password: 'OptimaSuper2027!' },
      });
      assert.equal(rlRes.status, 429);
      simulateRateLimited = false;
      api.clearRateLimitsForTests();

      // 2. Forgot password sends continueUrl to `${PUBLIC_URL}/?passwordReset=1` (NOT /reset-password)
      const forgotRes = await invoke(api.forgotRoute.POST, '/api/auth/forgot-password', {
        method: 'POST',
        headers: { origin: PUBLIC_URL, 'sec-fetch-site': 'same-origin' },
        body: { email: SUPER_ADMIN },
      });
      assert.equal(forgotRes.status, 200);
      assert.equal(capturedResetContinueUrl, `${PUBLIC_URL}/?passwordReset=1`);

      // 3. Super Admin signs in cleanly even with stale authProviderUid (UID relinked, no IDENTITY_CONFLICT)
      //    and 6 consecutive successful logins do NOT trigger rate limit lockout because success clears counter.
      let sessionCookie = '';
      for (let i = 0; i < 6; i++) {
        const loginRes = await invoke(api.loginRoute.POST, '/api/auth/login', {
          method: 'POST',
          headers: { origin: PUBLIC_URL, 'sec-fetch-site': 'same-origin' },
          body: { email: SUPER_ADMIN, password: 'OptimaSuper2027!' },
        });
        assert.equal(loginRes.status, 200, `Expected successful login attempt #${i + 1}`);
        const payload = await loginRes.json();
        assert.equal(payload.user.email, SUPER_ADMIN);
        assert.equal(payload.user.role, 'ADMIN');
        sessionCookie = extractCookie(loginRes);
        assert.ok(sessionCookie.includes('.'));
      }

      // 4. Verify /api/auth/session returns authenticated Super Admin
      const sessionRes = await invoke(api.sessionRoute.GET, '/api/auth/session', {
        cookie: sessionCookie,
      });
      assert.equal(sessionRes.status, 200);
      const sessionBody = await sessionRes.json();
      assert.equal(sessionBody.authenticated, true);
      assert.equal(sessionBody.user.email, SUPER_ADMIN);
      assert.equal(sessionBody.user.role, 'ADMIN');
      assert.equal(sessionBody.user.isSuperAdmin, true);

      // 5. Verify Super Admin User Management: list, add staff, invite staff, delete staff, protect self
      const listUsersRes = await invoke(api.usersRoute.GET, '/api/users', {
        cookie: sessionCookie,
      });
      assert.equal(listUsersRes.status, 200);
      const listUsersBody = await listUsersRes.json();
      assert.ok(listUsersBody.users.some((u) => u.email === SUPER_ADMIN && u.protected === true));

      const addStaffRes = await invoke(api.usersRoute.POST, '/api/users', {
        method: 'POST',
        cookie: sessionCookie,
        headers: { origin: PUBLIC_URL, 'sec-fetch-site': 'same-origin' },
        body: { email: 'qa.staff@optima-training.com', role: 'USER', active: true },
      });
      assert.equal(addStaffRes.status, 200);
      const addStaffBody = await addStaffRes.json();
      assert.equal(addStaffBody.email, 'qa.staff@optima-training.com');
      assert.ok(addStaffBody.invite.setupUrl.startsWith(`${PUBLIC_URL}/reset-password?setupToken=`));

      const inviteRes = await invoke(api.inviteRoute.POST, '/api/users/invite', {
        method: 'POST',
        cookie: sessionCookie,
        headers: { origin: PUBLIC_URL, 'sec-fetch-site': 'same-origin' },
        body: { email: 'qa.staff@optima-training.com' },
      });
      assert.equal(inviteRes.status, 200);

      const protectSelfDelete = await invoke(api.usersRoute.DELETE, '/api/users', {
        method: 'DELETE',
        cookie: sessionCookie,
        body: { email: SUPER_ADMIN },
      });
      assert.equal(protectSelfDelete.status, 400);

      const delStaffRes = await invoke(api.usersRoute.DELETE, '/api/users', {
        method: 'DELETE',
        cookie: sessionCookie,
        body: { email: 'qa.staff@optima-training.com' },
      });
      assert.equal(delStaffRes.status, 200);

      // 6. Verify workspace core endpoints work for Super Admin
      const docPayload = {
        documentType: 'QUOTATION',
        documentNo: 'QT-2612-901',
        issueDate: '2026-12-10',
        documentStatus: 'ISSUED',
        clientCompany: 'Test Client Co., Ltd.',
        currency: 'THB',
        priceMode: 'EXCLUDE',
        vatRate: 7,
        withholdingTaxRate: 3,
        items: [
          {
            id: 'item-1',
            mode: 'AMOUNT',
            amount: 50000,
            description: 'Executive Coaching',
            details: 'Leadership Workshop',
          },
        ],
      };
      const createDocRes = await invoke(api.docsRoute.POST, '/api/documents', {
        method: 'POST',
        cookie: sessionCookie,
        body: { ...docPayload, payload: docPayload },
      });
      assert.equal(createDocRes.status, 200);

      const [docsRes, settingsRes, profileRes, whtRes] = await Promise.all([
        invoke(api.docsRoute.GET, '/api/documents', { cookie: sessionCookie }),
        invoke(api.settingsRoute.GET, '/api/settings', { cookie: sessionCookie }),
        invoke(api.profileRoute.GET, '/api/profile', { cookie: sessionCookie }),
        invoke(api.whtRoute.GET, '/api/withholding', { cookie: sessionCookie }),
      ]);
      assert.equal(docsRes.status, 200);
      assert.equal(settingsRes.status, 200);
      assert.equal(profileRes.status, 200);
      assert.equal(whtRes.status, 200);
      const docsBody = await docsRes.json();
      assert.ok(docsBody.documents.some((d) => d.documentNo === 'QT-2612-901'));

      // 7. Logout revokes session server-side
      const logoutRes = await invoke(api.logoutRoute.POST, '/api/auth/logout', {
        method: 'POST',
        cookie: sessionCookie,
        headers: { origin: PUBLIC_URL, 'sec-fetch-site': 'same-origin' },
      });
      assert.equal(logoutRes.status, 200);

      const afterLogoutRes = await invoke(api.sessionRoute.GET, '/api/auth/session', {
        cookie: sessionCookie,
      });
      assert.equal(afterLogoutRes.status, 401);
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
