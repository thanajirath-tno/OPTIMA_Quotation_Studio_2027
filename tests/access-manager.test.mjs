import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const bundle = await build({
  stdin: {
    contents:
      'import{createRoot}from"react-dom/client";import AccessManager from"./app/access-manager";window.mount=()=>createRoot(document.getElementById("root")).render(<AccessManager lang="en" email="self@optima-training.com" onDirty={d=>window.dirty=d}/>);',
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
});

const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
async function until(predicate) {
  for (let i = 0; i < 100 && !predicate(); i++) await wait(20);
  assert.ok(predicate(), 'Access control reaches expected state');
}
const click = (w, label) => {
  const b = [...w.document.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label,
  );
  assert.ok(b, label);
  b.click();
  return b;
};
const fill = (w, label, value) => {
  const el = w.document.querySelector(`[aria-label="${label}"]`);
  assert.ok(el, label);
  Object.getOwnPropertyDescriptor(
    el.tagName === 'SELECT' ? w.HTMLSelectElement.prototype : w.HTMLInputElement.prototype,
    'value',
  ).set.call(el, value);
  el.dispatchEvent(new w.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
};

async function setup(override) {
  const dom = new JSDOM('<div id="root"></div>', {
    url: 'https://qa.invalid',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const writes = [];
  const deletes = [];
  const invites = [];
  let reads = 0;
  const rows = [
    { email: 'owner@optima-training.com', role: 'ADMIN', active: true, protected: true },
    { email: 'self@optima-training.com', role: 'ADMIN', active: true },
    {
      email: 'staff@optima-training.com',
      role: 'USER',
      active: true,
      identityConflict: {
        attemptedUid: 'uid-other',
        detectedAt: '2026-11-01T00:00:00.000Z',
        reason: 'PROVIDER_UID_MISMATCH',
      },
    },
  ];
  w.fetch = async (url, opts = {}) => {
    if (override) {
      const r = override(url, opts);
      if (r) return r;
    }
    if (url === '/api/users/invite' && opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      invites.push(body);
      return Response.json({ ok: true, email: body.email, inviteSentAt: '2026-12-01T00:00:00.000Z' });
    }
    assert.equal(url, '/api/users');
    if (opts.method === 'POST') {
      writes.push(JSON.parse(opts.body));
      return Response.json({ email: writes.at(-1).email });
    }
    if (opts.method === 'DELETE') {
      const body = JSON.parse(opts.body);
      deletes.push(body);
      return Response.json({ ok: true, email: body.email, deleted: true });
    }
    reads++;
    return Response.json({ users: rows, providerConfigured: true });
  };
  w.eval(bundle.outputFiles[0].text);
  w.mount();
  for (let i = 0; i < 100 && !w.document.querySelector('.access-row'); i++) await wait();
  return { dom, w, writes, deletes, invites, reads: () => reads };
}

test('Access management requires inline confirmation before changing role or disabling, retains protected/self access, and saves cleanly', async () => {
  const { dom, w, writes, reads } = await setup();
  try {
    assert.equal(click(w, 'Edit owner@optima-training.com').disabled, true);
    assert.equal(click(w, 'Edit self@optima-training.com').disabled, true);
    assert.match(w.document.querySelector('[aria-label="staff@optima-training.com"]').textContent, /PROVIDER_UID_MISMATCH/);

    click(w, 'Edit staff@optima-training.com');
    await until(() => w.document.activeElement?.getAttribute('aria-label') === 'Edit role');
    fill(w, 'Edit role', 'ADMIN');
    fill(w, 'Edit status', 'false');
    await wait();
    assert.equal(w.dirty, true);

    // First click reveals inline confirmation without writing yet
    click(w, 'Save access');
    await until(() => !!w.document.querySelector('.access-confirm'));
    assert.equal(writes.length, 0);

    // Second click confirms and persists
    click(w, 'Confirm save');
    await until(
      () =>
        !!w.document.querySelector('.access-success') &&
        w.dirty === false &&
        w.document.activeElement?.getAttribute('aria-label') === 'Edit staff@optima-training.com',
    );
    assert.deepEqual(writes, [{ email: 'staff@optima-training.com', role: 'ADMIN', active: false }]);
    assert.equal(reads(), 1);
    assert.match(w.document.querySelector('[aria-label="staff@optima-training.com"]').textContent, /ADMINDisabled/);
    assert.match(w.document.querySelector('.access-success').textContent, /Access saved/);
  } finally {
    dom.window.close();
  }
});

test('Access management can send one-time password setup invite from user row', async () => {
  const { dom, w, invites } = await setup();
  try {
    click(w, 'Send invite staff@optima-training.com');
    await until(() => !!w.document.querySelector('.access-success'));
    assert.deepEqual(invites, [{ email: 'staff@optima-training.com' }]);
    assert.match(w.document.querySelector('.access-success').textContent, /Password setup invite sent/);
  } finally {
    dom.window.close();
  }
});

test('Access management cancels cleanly and rejects duplicate add without overwriting a user', async () => {
  const { dom, w, writes } = await setup();
  try {
    click(w, 'Edit staff@optima-training.com');
    await wait();
    fill(w, 'Edit role', 'ADMIN');
    await wait();
    click(w, 'Cancel');
    await wait();
    assert.equal(w.dirty, false);
    assert.match(w.document.querySelector('[aria-label="staff@optima-training.com"]').textContent, /USER/);
    fill(w, 'New user email', ' STAFF@optima-training.com ');
    await wait();
    w.document.querySelector('.access-add').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await wait();
    assert.equal(writes.length, 0);
    assert.match(w.document.querySelector('[role="alert"]').textContent, /already exists/);
  } finally {
    dom.window.close();
  }
});

test('Access management preserves edited fields on server error and allows an explicit retry', async () => {
  let fail = true;
  const { dom, w, writes } = await setup((url, opts) =>
    url === '/api/users' && opts.method === 'POST' && fail
      ? Promise.resolve(Response.json({ error: 'Permission update rejected' }, { status: 409 }))
      : undefined,
  );
  try {
    click(w, 'Edit staff@optima-training.com');
    await wait();
    fill(w, 'Edit role', 'ADMIN');
    await wait();
    click(w, 'Save access');
    await until(() => !!w.document.querySelector('.access-confirm'));
    click(w, 'Confirm save');
    await until(() => /rejected/.test(w.document.querySelector('[role="alert"]')?.textContent || ''));
    assert.equal(w.document.querySelector('[aria-label="Edit role"]').value, 'ADMIN');
    assert.equal(w.dirty, true);
    assert.match(w.document.querySelector('[role="alert"]').textContent, /rejected/);
    fail = false;
    click(w, 'Confirm save');
    await until(() => writes.length === 1 && w.dirty === false);
    assert.equal(writes.length, 1);
    assert.equal(w.dirty, false);
  } finally {
    dom.window.close();
  }
});

test('Access management load failure is visible and retry recovers; email search has an empty state', async () => {
  let fail = true;
  const { dom, w } = await setup((_url, opts) =>
    opts.method !== 'POST' && fail
      ? Promise.resolve(Response.json({ error: 'Access temporarily unavailable' }, { status: 503 }))
      : undefined,
  );
  try {
    assert.match(w.document.querySelector('[role="alert"]').textContent, /unavailable/);
    assert.equal(click(w, 'Add user').disabled, true);
    fail = false;
    click(w, 'Retry');
    await wait(60);
    assert.equal(w.document.querySelectorAll('.access-row').length, 3);
    const input = w.document.querySelector('input[type="search"]');
    Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set.call(
      input,
      'missing@optima-training.com',
    );
    input.dispatchEvent(new w.Event('input', { bubbles: true }));
    await wait();
    assert.match(w.document.querySelector('.access-empty').textContent, /No users match/);
  } finally {
    dom.window.close();
  }
});

test('Access management requires inline confirmation before permanently deleting a non-protected user', async () => {
  const { dom, w, deletes } = await setup();
  try {
    assert.equal(
      w.document.querySelector('button[aria-label="Delete owner@optima-training.com"]'),
      null,
    );
    assert.equal(
      w.document.querySelector('button[aria-label="Delete self@optima-training.com"]'),
      null,
    );

    click(w, 'Delete staff@optima-training.com');
    await until(() => !!w.document.querySelector('.access-confirm'));
    assert.equal(deletes.length, 0);

    click(w, 'Confirm delete');
    await until(
      () =>
        !w.document.querySelector('[aria-label="staff@optima-training.com"]') &&
        !!w.document.querySelector('.access-success'),
    );
    assert.deepEqual(deletes, [{ email: 'staff@optima-training.com' }]);
    assert.match(w.document.querySelector('.access-success').textContent, /User removed/);
  } finally {
    dom.window.close();
  }
});
