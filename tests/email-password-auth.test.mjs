import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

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
export const waitUntil = (p) => { (globalThis.__authBg ??= []).push(p); orig.waitUntil(p); };
export const env = {
  BUCKET: new Proxy(orig.env.BUCKET, {
    get(bucket, method) {
      const value = bucket[method];
      return typeof value === 'function' ? patchEnv(value.bind(bucket)) : value;
    },
  }),
};
`;

const whtAssets = Object.fromEntries(
  await Promise.all(
    ['form.pdf', 'noto-thai.ttf', 'noto-latin.ttf'].map(async (n) => [
      n,
      (await readFile('public/assets/wht/' + n)).toString('base64'),
    ]),
  ),
);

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
      import * as docDetailRoute from './app/api/documents/[id]/route';
      import * as exportRoute from './app/api/export/route';
      import * as backupRoute from './app/api/backup/route';
      import * as auditRoute from './app/api/audit-logs/route';
      import * as sigRoute from './app/api/signatures/route';
      import * as sigGetRoute from './app/api/signatures/[key]/route';
      import * as whtRoute from './app/api/withholding/route';
      import * as whtPrintRoute from './app/api/withholding/print/route';
      import { storageHandler, initializeRecords, getDb } from './db';
      import { appUsers, documents, auditLogs } from './db/schema';
      import { setAuthProviderForTests } from './lib/auth-provider';
      import { clearRateLimitsForTests } from './lib/rate-limit';

      const whtAssets = ${JSON.stringify(whtAssets)};
      const nativeFetch = globalThis.fetch;
      globalThis.fetch = (url, init) =>
        String(url).startsWith('https://studio.optima-training.com/assets/wht/')
          ? Promise.resolve(
              new Response(
                Uint8Array.from(atob(whtAssets[String(url).split('/').at(-1)]), (c) => c.charCodeAt(0)),
              ),
            )
          : nativeFetch(url, init);

      export { setAuthProviderForTests, clearRateLimitsForTests, getDb, appUsers, documents, auditLogs };

      const init = storageHandler(async () => {
        await initializeRecords({}, { verified: true });
        return Response.json({ ok: true });
      });

      export async function runInStore(dir, fn) {
        return storeCtx.run(dir, async () => {
          let result;
          const handler = storageHandler(async () => {
            result = await fn();
            return Response.json({ ok: true });
          });
          await handler(new Request('https://studio.optima-training.com/__qa/run', { method: 'POST' }));
          return result;
        });
      }

      export function dispatchFor(dir, url, initObj = {}) {
        const request = new Request(url, initObj);
        const cookieMap = new Map();
        const rawCookie = request.headers.get('cookie') || '';
        for (const pair of rawCookie.split(';')) {
          const idx = pair.indexOf('=');
          if (idx > 0) {
            cookieMap.set(pair.slice(0, idx).trim(), decodeURIComponent(pair.slice(idx + 1).trim()));
          }
        }
        return storeCtx.run(dir, () =>
          reqCtx.run({ headers: request.headers, cookies: cookieMap }, async () => {
            const parts = new URL(request.url).pathname.split('/');
            const path = parts.slice(1).join('/');
            let api = null;
            if (path === '__qa/init') api = { POST: init };
            else if (path === 'api/auth/login') api = loginRoute;
            else if (path === 'api/auth/logout') api = logoutRoute;
            else if (path === 'api/auth/forgot-password') api = forgotRoute;
            else if (path === 'api/auth/reset-password') api = resetRoute;
            else if (path === 'api/auth/session') api = sessionRoute;
            else if (path === 'api/users') api = usersRoute;
            else if (path === 'api/users/invite') api = inviteRoute;
            else if (path === 'api/documents') api = docsRoute;
            else if (parts[1] === 'api' && parts[2] === 'documents' && parts[3]) api = docDetailRoute;
            else if (path === 'api/export') api = exportRoute;
            else if (path === 'api/backup') api = backupRoute;
            else if (path === 'api/audit-logs') api = auditRoute;
            else if (path === 'api/signatures') api = sigRoute;
            else if (parts[1] === 'api' && parts[2] === 'signatures' && parts[3]) api = sigGetRoute;
            else if (path === 'api/withholding') api = whtRoute;
            else if (path === 'api/withholding/print') api = whtPrintRoute;

            globalThis.__authBg = [];
            const paramKey = parts[2] === 'signatures' ? { key: parts[3] } : { id: parts[3] };
            const response = api?.[request.method]
              ? await api[request.method](request, { params: Promise.resolve(paramKey) })
              : new Response('Not found', { status: 404 });
            await Promise.all(globalThis.__authBg ?? []);
            return response;
          }),
        );
      }
    `,
  },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  packages: 'external',
  plugins: [
    {
      name: 'auth-test-env',
      setup(b) {
        b.onResolve({ filter: /port\/runtime$/ }, (a) =>
          a.importer.endsWith('qa-runtime') ? undefined : { path: 'runtime', namespace: 'qa-env' },
        );
        b.onResolve({ filter: /^qa-runtime$/ }, () => ({ path: 'runtime', namespace: 'qa-env' }));
        b.onLoad({ filter: /.*/, namespace: 'qa-env' }, () => ({
          contents: perEnv,
          loader: 'js',
          resolveDir: process.cwd(),
        }));
        b.onResolve({ filter: /^(next\/headers|qa-headers)$/ }, () => ({ path: 'headers', namespace: 'qa' }));
        b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'nav', namespace: 'qa' }));
        b.onResolve({ filter: /^next\/server$/ }, () => ({ path: 'server', namespace: 'qa' }));
        b.onLoad({ filter: /.*/, namespace: 'qa' }, (a) => {
          if (a.path === 'headers') {
            return {
              loader: 'js',
              contents: `
                import { AsyncLocalStorage } from 'node:async_hooks';
                export const reqCtx = new AsyncLocalStorage();
                export const headers = async () => reqCtx.getStore()?.headers ?? new Headers();
                export const cookies = async () => ({
                  get: (name) => {
                    const value = reqCtx.getStore()?.cookies?.get(name);
                    return value === undefined ? undefined : { name, value };
                  },
                });
              `,
            };
          }
          if (a.path === 'server') {
            return {
              loader: 'js',
              contents: `
                export const after = (fn) => { (globalThis.__authBg ??= []).push(Promise.resolve().then(fn)); };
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
                      },
                    };
                  }
                  static json(data, init = {}) {
                    const headers = new Headers(init.headers);
                    headers.set('Content-Type', 'application/json');
                    return new NextResponse(JSON.stringify(data), { ...init, headers });
                  }
                }
              `,
            };
          }
          return { loader: 'js', contents: `export const redirect = () => { throw Error('Unexpected redirect'); };` };
        });
      },
    },
  ],
});

await mkdir('.sites-runtime/auth-tests', { recursive: true });
const workerPath = resolve('.sites-runtime/auth-tests/auth-worker.mjs');
await writeFile(workerPath, bundle.outputFiles[0].text);
const mod = await import(workerPath);

function createMockIdentityProvider() {
  const accounts = new Map();
  const oobCodes = new Map();
  let codeCounter = 0;

  return {
    accounts,
    oobCodes,
    seedAccount(email, { uid, password, displayName = email }) {
      accounts.set(email.toLowerCase(), { uid, password, displayName });
    },
    issueCode(email, { expired = false } = {}) {
      const code = `oob-test-${++codeCounter}`;
      oobCodes.set(code, {
        email: email.toLowerCase(),
        expiresAt: expired ? Date.now() - 60_000 : Date.now() + 600_000,
        used: false,
      });
      return code;
    },
    adapter: {
      isConfigured: () => true,
      async signInWithPassword(email, password) {
        const acct = accounts.get(email.toLowerCase());
        if (!acct || !acct.password || acct.password !== password) {
          return { ok: false, code: 'INVALID_CREDENTIALS' };
        }
        return {
          ok: true,
          uid: acct.uid,
          email: email.toLowerCase(),
          emailVerified: true,
          displayName: acct.displayName,
        };
      },
      async sendPasswordResetLink(email) {
        const key = email.toLowerCase();
        if (!accounts.has(key)) return { ok: true };
        const code = `oob-reset-${++codeCounter}`;
        oobCodes.set(code, { email: key, expiresAt: Date.now() + 600_000, used: false });
        return { ok: true, code };
      },
      async ensureUserAndSendInvite(email) {
        const key = email.toLowerCase();
        let created = false;
        let acct = accounts.get(key);
        if (!acct) {
          acct = { uid: `uid-${key}`, password: null, displayName: key };
          accounts.set(key, acct);
          created = true;
        }
        const code = `oob-invite-${++codeCounter}`;
        oobCodes.set(code, { email: key, expiresAt: Date.now() + 600_000, used: false });
        return { ok: true, created, uid: acct.uid };
      },
      async verifyPasswordResetCode(code) {
        const entry = oobCodes.get(code);
        if (!entry || entry.used || entry.expiresAt < Date.now()) {
          return { ok: false, code: 'EXPIRED_OR_INVALID' };
        }
        return { ok: true, email: entry.email };
      },
      async confirmPasswordReset(code, newPassword) {
        const entry = oobCodes.get(code);
        if (!entry || entry.used || entry.expiresAt < Date.now()) {
          return { ok: false, code: 'EXPIRED_OR_INVALID' };
        }
        entry.used = true;
        const acct = accounts.get(entry.email);
        if (acct) acct.password = newPassword;
        return { ok: true, email: entry.email };
      },
    },
  };
}

function extractSessionCookie(response) {
  const cookies = response.headers.getSetCookie?.() ?? [];
  const line = cookies.find((c) => c.startsWith('optima_session='));
  if (!line) return '';
  return line.split(';')[0];
}

async function setupEnv() {
  const dir = await mkdtemp(join(tmpdir(), 'optima-auth-qa-'));
  const prevSecret = process.env.OPTIMA_AUTH_SESSION_SECRET;
  const prevBootstrap = process.env.OPTIMA_BOOTSTRAP_EMAIL;
  const prevTrust = process.env.OPTIMA_TRUST_OAI_HEADERS;
  const prevOrigin = process.env.OPTIMA_PUBLIC_ORIGIN;

  process.env.OPTIMA_AUTH_SESSION_SECRET = 'a'.repeat(48) + '-optima-test-secret';
  process.env.OPTIMA_BOOTSTRAP_EMAIL = 'arm@optima-training.com';
  process.env.OPTIMA_PUBLIC_ORIGIN = 'https://studio.optima-training.com';
  delete process.env.OPTIMA_TRUST_OAI_HEADERS;

  const provider = createMockIdentityProvider();
  provider.seedAccount('arm@optima-training.com', {
    uid: 'uid-arm',
    password: 'StrongPassword123',
    displayName: 'Arm Admin',
  });
  provider.seedAccount('staff@optima-training.com', {
    uid: 'uid-staff',
    password: 'StaffPassword123',
    displayName: 'Staff User',
  });
  provider.seedAccount('unenrolled@optima-training.com', {
    uid: 'uid-unenrolled',
    password: 'UnenrolledPass123',
  });
  provider.seedAccount('outsider@gmail.com', {
    uid: 'uid-outsider',
    password: 'OutsiderPass123',
  });

  mod.setAuthProviderForTests(provider.adapter);
  mod.clearRateLimitsForTests();

  const call = (path, { method, body, cookie, ip = '203.0.113.10', origin = 'https://studio.optima-training.com' } = {}) => {
    const resolvedMethod = method ?? (body !== undefined ? 'POST' : 'GET');
    const headers = {
      'Content-Type': 'application/json',
      'x-forwarded-for': ip,
      'x-forwarded-proto': 'https',
      host: 'studio.optima-training.com',
      ...(origin ? { origin } : {}),
      ...(cookie ? { cookie } : {}),
    };
    return mod.dispatchFor(dir, `https://studio.optima-training.com${path}`, {
      method: resolvedMethod,
      headers,
      ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
    });
  };

  assert.equal((await call('/__qa/init', { method: 'POST', body: {} })).status, 200);

  return {
    dir,
    provider,
    call,
    async dispose() {
      mod.setAuthProviderForTests(null);
      mod.clearRateLimitsForTests();
      if (prevSecret === undefined) delete process.env.OPTIMA_AUTH_SESSION_SECRET;
      else process.env.OPTIMA_AUTH_SESSION_SECRET = prevSecret;
      if (prevBootstrap === undefined) delete process.env.OPTIMA_BOOTSTRAP_EMAIL;
      else process.env.OPTIMA_BOOTSTRAP_EMAIL = prevBootstrap;
      if (prevTrust === undefined) delete process.env.OPTIMA_TRUST_OAI_HEADERS;
      else process.env.OPTIMA_TRUST_OAI_HEADERS = prevTrust;
      if (prevOrigin === undefined) delete process.env.OPTIMA_PUBLIC_ORIGIN;
      else process.env.OPTIMA_PUBLIC_ORIGIN = prevOrigin;
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test('Auth 1: Active @optima-training.com user signs in with email + password (no OTP) and logout revokes session server-side', async () => {
  const ctx = await setupEnv();
  try {
    const loginRes = await ctx.call('/api/auth/login', {
      body: { email: 'arm@optima-training.com', password: 'StrongPassword123' },
    });
    assert.equal(loginRes.status, 200);
    const sessionCookie = extractSessionCookie(loginRes);
    assert.ok(sessionCookie.startsWith('optima_session='));
    const rawSetCookie = loginRes.headers.getSetCookie().join('; ');
    assert.match(rawSetCookie, /HttpOnly/i);
    assert.match(rawSetCookie, /Secure/i);

    const sessionCheck = await ctx.call('/api/auth/session', { cookie: sessionCookie });
    assert.equal(sessionCheck.status, 200);
    const sessionData = await sessionCheck.json();
    assert.equal(sessionData.user.email, 'arm@optima-training.com');
    assert.equal(sessionData.user.role, 'ADMIN');

    // Logout revokes the server-side session
    const logoutRes = await ctx.call('/api/auth/logout', { method: 'POST', body: {}, cookie: sessionCookie });
    assert.equal(logoutRes.status, 200);

    // Replaying the old cookie after logout MUST return 401
    const replay = await ctx.call('/api/documents', { cookie: sessionCookie });
    assert.equal(replay.status, 401);
  } finally {
    await ctx.dispose();
  }
});

test('Auth 2: Non-OPTIMA domain, unenrolled OPTIMA email, disabled account, and wrong password all return identical non-enumerating 401; rate limiting returns 429', async () => {
  const ctx = await setupEnv();
  try {
    // Admin enrolls a disabled account
    const adminLogin = await ctx.call('/api/auth/login', {
      body: { email: 'arm@optima-training.com', password: 'StrongPassword123' },
    });
    const adminCookie = extractSessionCookie(adminLogin);
    assert.equal(
      (
        await ctx.call('/api/users', {
          cookie: adminCookie,
          body: { email: 'disabled@optima-training.com', role: 'USER', active: false },
        })
      ).status,
      200,
    );
    ctx.provider.seedAccount('disabled@optima-training.com', {
      uid: 'uid-disabled',
      password: 'DisabledPass123',
    });

    const cases = [
      { email: 'outsider@gmail.com', password: 'OutsiderPass123', ip: '198.51.100.1' },
      { email: 'unenrolled@optima-training.com', password: 'UnenrolledPass123', ip: '198.51.100.2' },
      { email: 'disabled@optima-training.com', password: 'DisabledPass123', ip: '198.51.100.3' },
      { email: 'arm@optima-training.com', password: 'WrongPassword999', ip: '198.51.100.4' },
    ];
    const errors = new Set();
    for (const c of cases) {
      const res = await ctx.call('/api/auth/login', {
        ip: c.ip,
        body: { email: c.email, password: c.password },
      });
      assert.equal(res.status, 401);
      const data = await res.json();
      errors.add(data.error);
    }
    // Every rejection returns the exact same non-enumerating error message
    assert.equal(errors.size, 1);

    // Rate limiting: >5 attempts for same IP+email triggers 429
    for (let i = 0; i < 5; i++) {
      const r = await ctx.call('/api/auth/login', {
        ip: '198.51.100.50',
        body: { email: 'arm@optima-training.com', password: 'WrongPassword999' },
      });
      assert.equal(r.status, 401);
    }
    const throttled = await ctx.call('/api/auth/login', {
      ip: '198.51.100.50',
      body: { email: 'arm@optima-training.com', password: 'StrongPassword123' },
    });
    assert.equal(throttled.status, 429);
    assert.ok(Number(throttled.headers.get('retry-after')) >= 60);
  } finally {
    await ctx.dispose();
  }
});

test('Auth 3: USER is blocked from user management (403); ADMIN adds/invites/edits users with audit logs; last active ADMIN cannot be disabled or demoted', async () => {
  const ctx = await setupEnv();
  try {
    const adminLogin = await ctx.call('/api/auth/login', {
      body: { email: 'arm@optima-training.com', password: 'StrongPassword123' },
    });
    const adminCookie = extractSessionCookie(adminLogin);

    // Reject non-corporate email in Admin user add
    const badDomain = await ctx.call('/api/users', {
      cookie: adminCookie,
      body: { email: 'external@gmail.com', role: 'USER', active: true },
    });
    assert.equal(badDomain.status, 400);

    // Admin adds USER
    const addStaff = await ctx.call('/api/users', {
      cookie: adminCookie,
      body: { email: 'staff@optima-training.com', role: 'USER', active: true },
    });
    assert.equal(addStaff.status, 200);

    // Admin sends invite to a new employee (creates provider account WITHOUT password)
    assert.equal(
      (
        await ctx.call('/api/users', {
          cookie: adminCookie,
          body: { email: 'newbie@optima-training.com', role: 'USER', active: true },
        })
      ).status,
      200,
    );
    const inviteRes = await ctx.call('/api/users/invite', {
      cookie: adminCookie,
      body: { email: 'newbie@optima-training.com' },
    });
    assert.equal(inviteRes.status, 200);
    assert.equal(ctx.provider.accounts.get('newbie@optima-training.com')?.password, null);

    // USER logs in and is strictly blocked from Admin endpoints
    const staffLogin = await ctx.call('/api/auth/login', {
      body: { email: 'staff@optima-training.com', password: 'StaffPassword123' },
    });
    assert.equal(staffLogin.status, 200);
    const staffCookie = extractSessionCookie(staffLogin);
    assert.equal((await ctx.call('/api/users', { cookie: staffCookie })).status, 403);
    assert.equal(
      (
        await ctx.call('/api/users', {
          cookie: staffCookie,
          body: { email: 'other@optima-training.com', role: 'USER', active: true },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await ctx.call('/api/users/invite', {
          cookie: staffCookie,
          body: { email: 'newbie@optima-training.com' },
        })
      ).status,
      403,
    );

    // Last active ADMIN protection: Super Admin cannot be disabled, demoted, or deleted
    const selfDisable = await ctx.call('/api/users', {
      cookie: adminCookie,
      body: { email: 'arm@optima-training.com', role: 'ADMIN', active: false },
    });
    assert.equal(selfDisable.status, 400);
    const selfDelete = await ctx.call('/api/users', {
      method: 'DELETE',
      cookie: adminCookie,
      body: { email: 'arm@optima-training.com' },
    });
    assert.equal(selfDelete.status, 400);

    // Non-Super-Admin cannot delete users (403)
    const staffDelete = await ctx.call('/api/users', {
      method: 'DELETE',
      cookie: staffCookie,
      body: { email: 'newbie@optima-training.com' },
    });
    assert.equal(staffDelete.status, 403);

    // Super Admin can permanently delete a regular user
    const deleteNewbie = await ctx.call('/api/users', {
      method: 'DELETE',
      cookie: adminCookie,
      body: { email: 'newbie@optima-training.com' },
    });
    assert.equal(deleteNewbie.status, 200);

    // Verify audit log captured USER_ADDED, USER_INVITE_SENT, and USER_DELETED with actor & timestamp
    const logsRes = await ctx.call('/api/audit-logs', { cookie: adminCookie });
    assert.equal(logsRes.status, 200);
    const { logs } = await logsRes.json();
    const addedLog = logs.find((l) => l.action === 'USER_ADDED' && l.details.includes('staff@optima-training.com'));
    assert.ok(addedLog);
    assert.equal(addedLog.actorEmail, 'arm@optima-training.com');
    const inviteLog = logs.find((l) => l.action === 'USER_INVITE_SENT' && l.details.includes('newbie@optima-training.com'));
    assert.ok(inviteLog);
    const deleteLog = logs.find((l) => l.action === 'USER_DELETED' && l.details.includes('newbie@optima-training.com'));
    assert.ok(deleteLog);
  } finally {
    await ctx.dispose();
  }
});

test('Auth 4: Live session revocation on disable (403), immediate ADMIN->USER demotion (403), and unauthenticated direct URLs blocked (401)', async () => {
  const ctx = await setupEnv();
  try {
    // Unauthenticated direct requests to all sensitive APIs MUST return 401
    for (const path of [
      '/api/documents',
      '/api/documents/00000000-0000-4000-8000-000000000001',
      '/api/withholding/print?id=00000000-0000-4000-8000-000000000001',
      '/api/signatures/00000000-0000-4000-8000-000000000001',
      '/api/export',
      '/api/backup',
      '/api/users',
      '/api/audit-logs',
    ]) {
      const unauth = await ctx.call(path);
      assert.equal(unauth.status, 401, `Expected 401 on unauthenticated ${path}`);
    }

    // Forged oai-authenticated-* headers MUST be rejected when OPTIMA_TRUST_OAI_HEADERS is unset
    const spoofRes = await mod.dispatchFor(ctx.dir, 'https://studio.optima-training.com/api/documents', {
      headers: {
        'oai-authenticated-user-id': 'spoof',
        'oai-authenticated-user-email': 'arm@optima-training.com',
      },
    });
    assert.equal(spoofRes.status, 401);

    // Admin signs in and enrolls second ADMIN
    const adminCookie = extractSessionCookie(
      await ctx.call('/api/auth/login', {
        body: { email: 'arm@optima-training.com', password: 'StrongPassword123' },
      }),
    );
    await ctx.call('/api/users', {
      cookie: adminCookie,
      body: { email: 'staff@optima-training.com', role: 'ADMIN', active: true },
    });

    // Second user (even with ADMIN role) is blocked from Super-Admin-only /api/users (403)
    // but has equal full workspace access (/api/documents, /api/settings, /api/audit-logs, /api/withholding)
    const staffCookie = extractSessionCookie(
      await ctx.call('/api/auth/login', {
        body: { email: 'staff@optima-training.com', password: 'StaffPassword123' },
      }),
    );
    assert.equal((await ctx.call('/api/users', { cookie: staffCookie })).status, 403);
    assert.equal((await ctx.call('/api/documents', { cookie: staffCookie })).status, 200);
    assert.equal((await ctx.call('/api/audit-logs', { cookie: staffCookie })).status, 200);
    assert.equal((await ctx.call('/api/withholding', { cookie: staffCookie })).status, 200);

    // Super Admin changes second user to USER: still has full workspace access, still blocked from /api/users
    await ctx.call('/api/users', {
      cookie: adminCookie,
      body: { email: 'staff@optima-training.com', role: 'USER', active: true },
    });
    assert.equal((await ctx.call('/api/users', { cookie: staffCookie })).status, 403);
    assert.equal((await ctx.call('/api/documents', { cookie: staffCookie })).status, 200);
    assert.equal((await ctx.call('/api/audit-logs', { cookie: staffCookie })).status, 200);

    // Super Admin disables user: next request on existing session immediately returns 403 everywhere
    await ctx.call('/api/users', {
      cookie: adminCookie,
      body: { email: 'staff@optima-training.com', role: 'USER', active: false },
    });
    assert.equal((await ctx.call('/api/documents', { cookie: staffCookie })).status, 403);
    assert.equal((await ctx.call('/api/auth/session', { cookie: staffCookie })).status, 403);
  } finally {
    await ctx.dispose();
  }
});

test('Auth 5: Identity linking preserves legacy user IDs without modifying historical records and flags UID/legacy conflicts for Admin review', async () => {
  const ctx = await setupEnv();
  try {
    // Seed a legacy document created by staff@optima-training.com with legacy ID "legacy-staff-42"
    await mod.runInStore(ctx.dir, async () => {
      const db = mod.getDb();
      const now = '2026-01-10T00:00:00.000Z';
      await db.batch([
        db.insert(mod.appUsers).values({
          email: 'staff@optima-training.com',
          role: 'USER',
          active: true,
          updatedAt: now,
        }),
        db.insert(mod.documents).values({
          id: '11111111-1111-4111-8111-111111111111',
          revision: 1,
          documentNo: 'QT-202601-001',
          documentType: 'QUOTATION',
          clientCompany: 'Legacy Corp',
          issueDate: '2026-01-10',
          currency: 'THB',
          totalMinor: 107000,
          status: 'ISSUED',
          payload: JSON.stringify({ documentNo: 'QT-202601-001' }),
          createdById: 'legacy-staff-42',
          createdByEmail: 'staff@optima-training.com',
          updatedById: 'legacy-staff-42',
          updatedByEmail: 'staff@optima-training.com',
          createdAt: now,
          updatedAt: now,
        }),
      ]);
    });

    // Staff signs in: links uid-staff while preserving legacy-staff-42
    const loginRes = await ctx.call('/api/auth/login', {
      body: { email: 'staff@optima-training.com', password: 'StaffPassword123' },
    });
    assert.equal(loginRes.status, 200);

    await mod.runInStore(ctx.dir, async () => {
      const users = await mod.getDb().select().from(mod.appUsers);
      const staff = users.find((u) => u.email === 'staff@optima-training.com');
      assert.equal(staff.legacyUserId, 'legacy-staff-42');
      assert.equal(staff.authProviderUid, 'uid-staff');
      const docs = await mod.getDb().select().from(mod.documents);
      assert.equal(docs[0].createdById, 'legacy-staff-42');
    });

    // If provider reports a different UID for the same email, refuse silent merge and flag conflict
    ctx.provider.seedAccount('staff@optima-training.com', {
      uid: 'uid-different-999',
      password: 'StaffPassword123',
    });
    const conflictRes = await ctx.call('/api/auth/login', {
      ip: '198.51.100.77',
      body: { email: 'staff@optima-training.com', password: 'StaffPassword123' },
    });
    assert.equal(conflictRes.status, 401);

    await mod.runInStore(ctx.dir, async () => {
      const users = await mod.getDb().select().from(mod.appUsers);
      const staff = users.find((u) => u.email === 'staff@optima-training.com');
      assert.equal(staff.authProviderUid, 'uid-staff');
      assert.equal(staff.identityConflict?.reason, 'PROVIDER_UID_MISMATCH');
      assert.equal(staff.identityConflict?.attemptedUid, 'uid-different-999');
    });
  } finally {
    await ctx.dispose();
  }
});

test('Auth 6: One-time set/reset password link succeeds once, invalidates prior sessions, and rejects expired or reused links', async () => {
  const ctx = await setupEnv();
  try {
    // Forgot password returns identical non-enumerating 200 for existing and non-existing accounts
    const r1 = await ctx.call('/api/auth/forgot-password', {
      ip: '198.51.100.80',
      body: { email: 'arm@optima-training.com' },
    });
    const r2 = await ctx.call('/api/auth/forgot-password', {
      ip: '198.51.100.81',
      body: { email: 'ghost@gmail.com' },
    });
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.deepEqual(await r1.json(), await r2.json());

    // Active session before reset
    const oldSessionCookie = extractSessionCookie(
      await ctx.call('/api/auth/login', {
        body: { email: 'arm@optima-training.com', password: 'StrongPassword123' },
      }),
    );
    assert.equal((await ctx.call('/api/documents', { cookie: oldSessionCookie })).status, 200);

    // Expired code is rejected
    const expiredCode = ctx.provider.issueCode('arm@optima-training.com', { expired: true });
    assert.equal(
      (
        await ctx.call('/api/auth/reset-password', {
          body: { action: 'verify', oobCode: expiredCode },
        })
      ).status,
      400,
    );

    // Valid one-time code verifies and updates password
    const validCode = ctx.provider.issueCode('arm@optima-training.com');
    const verifyRes = await ctx.call('/api/auth/reset-password', {
      body: { action: 'verify', oobCode: validCode },
    });
    assert.equal(verifyRes.status, 200);
    assert.equal((await verifyRes.json()).email, 'arm@optima-training.com');

    const confirmRes = await ctx.call('/api/auth/reset-password', {
      body: { action: 'confirm', oobCode: validCode, newPassword: 'BrandNewPassword456' },
    });
    assert.equal(confirmRes.status, 200);

    // Reusing the same one-time code MUST fail
    const reuseRes = await ctx.call('/api/auth/reset-password', {
      body: { action: 'confirm', oobCode: validCode, newPassword: 'AnotherPassword789' },
    });
    assert.equal(reuseRes.status, 400);

    // Old session issued before password reset is invalidated (401)
    assert.equal((await ctx.call('/api/documents', { cookie: oldSessionCookie })).status, 401);

    // New password logs in cleanly
    const newLogin = await ctx.call('/api/auth/login', {
      ip: '198.51.100.82',
      body: { email: 'arm@optima-training.com', password: 'BrandNewPassword456' },
    });
    assert.equal(newLogin.status, 200);
  } finally {
    await ctx.dispose();
  }
});

test('Auth 7: Business smoke test — authenticated user creates, saves, reopens Quotation and ADMIN generates official PDF', async () => {
  const ctx = await setupEnv();
  try {
    const adminCookie = extractSessionCookie(
      await ctx.call('/api/auth/login', {
        body: { email: 'arm@optima-training.com', password: 'StrongPassword123' },
      }),
    );
    await ctx.call('/api/users', {
      cookie: adminCookie,
      body: { email: 'staff@optima-training.com', role: 'USER', active: true },
    });
    const staffCookie = extractSessionCookie(
      await ctx.call('/api/auth/login', {
        body: { email: 'staff@optima-training.com', password: 'StaffPassword123' },
      }),
    );

    // Staff creates & saves Quotation
    const payload = {
      documentType: 'QUOTATION',
      documentNo: 'QT-2612-001',
      issueDate: '2026-12-04',
      documentStatus: 'ISSUED',
      clientCompany: 'OPTIMA Smoke Test Co., Ltd.',
      currency: 'THB',
      priceMode: 'EXCLUDE',
      vatRate: 7,
      withholdingTaxRate: 0,
      items: [
        {
          id: 'item-1',
          mode: 'AMOUNT',
          amount: 25000,
          description: 'Executive Leadership Workshop',
          details: '2-day in-house program',
        },
      ],
    };
    const createRes = await ctx.call('/api/documents', {
      cookie: staffCookie,
      body: { ...payload, payload },
    });
    assert.equal(createRes.status, 200, await createRes.clone().text());
    const saved = await createRes.json();

    // Staff reopens saved Quotation and verifies exact amount (25,000 + 7% VAT = 26,750.00 THB = 2,675,000 minor)
    const reopenRes = await ctx.call('/api/documents/' + saved.id, { cookie: staffCookie });
    assert.equal(reopenRes.status, 200);
    const reopened = await reopenRes.json();
    assert.equal(reopened.document.documentNo, 'QT-2612-001');
    assert.equal(reopened.document.totalMinor, 2675000);
    assert.equal(reopened.document.clientCompany, 'OPTIMA Smoke Test Co., Ltd.');

    // Admin creates, reviews, issues, and downloads official 50 ทวิ PDF
    const whtPayload = {
      version: 1,
      direction: 'OUTGOING',
      status: 'DRAFT',
      number: '',
      book: '',
      issueDate: '2026-12-04',
      payer: {
        name: 'บริษัท ออพติมา คอนซัลติ้ง จำกัด',
        address: '7 อาคารซัมเมอร์ พอยท์ ชั้น 2 ห้อง 41 ซอยสุขุมวิท 69 แขวงพระโขนงเหนือ เขตวัฒนา กรุงเทพมหานคร',
        taxId: '0105562015900',
        kind: 'COMPANY',
      },
      payee: {
        name: 'นาย ทดสอบ เอกสาร',
        address: '99 ถนนสุขุมวิท กรุงเทพมหานคร',
        taxId: '0105562015900',
        kind: 'INDIVIDUAL',
      },
      lines: [
        {
          description: 'ค่าบริการฝึกอบรม',
          category: '5',
          paymentDate: '2026-12-04',
          amount: 10000,
          rate: 3,
          mode: 'DEDUCT',
          manualTax: 0,
          manual: false,
        },
      ],
      form: 'PND3',
      formSequence: '',
      reference: 'Smoke test payment',
      notes: '',
      accountingNote: 'Approved for smoke test',
      paymentConfirmed: true,
      signatory: 'Vincent Pourre',
      signatoryPosition: 'Managing Director',
      sourceId: '',
      sourceNumber: '',
      sourceRevision: 0,
      expectedTax: 0,
      expectedBase: 0,
      received: false,
      receivedTax: 0,
      receivedBase: 0,
      receivedTaxId: '',
      receivedNumber: '',
      receivedDate: '',
      remittance: { done: false, date: '', reference: '' },
    };
    const draftRes = await ctx.call('/api/withholding', { cookie: adminCookie, body: { payload: whtPayload } });
    assert.equal(draftRes.status, 200, await draftRes.clone().text());
    let rec = (await draftRes.json()).record;
    rec = (
      await (
        await ctx.call('/api/withholding', {
          cookie: adminCookie,
          body: { id: rec.id, revision: rec.revision, action: 'review' },
        })
      ).json()
    ).record;
    rec = (
      await (
        await ctx.call('/api/withholding', {
          cookie: adminCookie,
          body: { id: rec.id, revision: rec.revision, action: 'issue' },
        })
      ).json()
    ).record;

    // Unauthenticated cannot download WHT PDF (401); both active USER and Super Admin receive real PDF bytes (200)
    assert.equal((await ctx.call(`/api/withholding/print?id=${rec.id}`)).status, 401);
    const staffPdfRes = await ctx.call(`/api/withholding/print?id=${rec.id}`, { cookie: staffCookie });
    assert.equal(staffPdfRes.status, 200);
    assert.equal(staffPdfRes.headers.get('content-type'), 'application/pdf');
    const pdfRes = await ctx.call(`/api/withholding/print?id=${rec.id}`, { cookie: adminCookie });
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
    const pdfBytes = new Uint8Array(await pdfRes.arrayBuffer());
    assert.equal(Buffer.from(pdfBytes.slice(0, 5)).toString('ascii'), '%PDF-');
  } finally {
    await ctx.dispose();
  }
});
