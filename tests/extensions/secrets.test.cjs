const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { ExtensionSecrets } = require('../../dist-electron/extensions/application/extension-secrets.js');
const { EncryptedSecretStore } = require('../../dist-electron/extensions/infrastructure/encrypted-secret-store.js');
const { SecretStorage } = require('../../dist-electron/extension-host/vscode-api/secret-storage.js');

const A = 'one.test';
const B = 'two.test';
function setup(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-secrets-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const dir = path.join(tmp, 'private');
  const state = { trusted: true, available: true, backend: 'gnome_libsecret' };
  // Model an opaque OS keyring. The packaged-app check uses real safeStorage.
  const contents = new Map();
  const backend = {
    isEncryptionAvailable: () => state.available,
    getSelectedStorageBackend: () => state.backend,
    encryptString: text => {
      const ticket = 'opaque-' + contents.size;
      contents.set(ticket, text);
      return Buffer.from(ticket);
    },
    decryptString: bytes => {
      const data = contents.get(bytes.toString());
      if (!data) throw new Error('internal details');
      return data;
    },
  };
  const open = () => {
    const store = new EncryptedSecretStore(() => dir, backend, 'linux');
    const app = new ExtensionSecrets(store, () => state.trusted);
    app.begin([A, B]);
    return app;
  };
  const secrets = (owner, app = open()) => new SecretStorage(async request => app.handle(owner, request));
  const file = owner => path.join(dir, createHash('sha256').update(owner).digest('hex') + '.bin');
  return { tmp, dir, file, open, secrets, state, backend };
}

test('OS-backed files round-trip after startup without storing names, values or plaintext staging files', async t => {
  const { secrets, dir, file } = setup(t);
  await secrets(A).store('sample-name', 'sample-text');
  assert.deepEqual(fs.readdirSync(dir), [path.basename(file(A))]);
  assert.doesNotMatch(fs.readFileSync(file(A), 'utf8'), /sample-name|sample-text/);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file(A)).mode & 0o777, 0o600);
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  }
  assert.equal(await secrets(A).get('sample-name'), 'sample-text');
  await secrets(A).delete('sample-name');
  assert.equal(await secrets(A).get('sample-name'), undefined);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('identical key names, empty strings and object property names are isolated by extension', async t => {
  const { secrets, file } = setup(t);
  const a = secrets(A), b = secrets(B);
  await Promise.all([a.store('__proto__', ''), b.store('__proto__', 'two'), a.store('constructor', 'one')]);
  assert.equal(await a.get('__proto__'), '');
  assert.equal(await b.get('__proto__'), 'two');
  assert.equal(await b.get('constructor'), undefined);
  assert.equal(await a.get('constructor'), 'one');
  fs.copyFileSync(file(A), file(B));
  await assert.rejects(b.get('constructor'), { code: 'HOST_UNAVAILABLE' });
});

test('changes fire once per committed mutation and subscriptions stop at disposal', async t => {
  const { secrets } = setup(t);
  const a = secrets(A);
  const keys = [];
  const sub = a.onDidChange(change => keys.push(change.key));
  await a.store('first', '1');
  await a.store('first', '1');
  await a.store('first', '2');
  await a.delete('first');
  await a.delete('first');
  sub.dispose();
  await a.store('second', '2');
  assert.deepEqual(keys, ['first', 'first', 'first']);
  a.dispose();
  await assert.rejects(a.get('first'), { code: 'HOST_UNAVAILABLE' });
});

test('basic text, unknown backend, missing keyring, untrusted folder and old generation all fail closed', async t => {
  const { secrets, state, open, dir } = setup(t);
  const app = open();
  const a = secrets(A, app);
  for (const backend of ['basic_text', 'unknown', 'other']) {
    state.backend = backend;
    await assert.rejects(a.store('private', 'text'), { code: 'HOST_UNAVAILABLE' });
  }
  state.backend = 'kwallet6';
  state.available = false;
  await assert.rejects(a.store('private', 'text'), { code: 'HOST_UNAVAILABLE' });
  state.available = true;
  state.trusted = false;
  await assert.rejects(a.store('private', 'text'), { code: 'HOST_UNAVAILABLE' });
  state.trusted = true;
  app.begin([B]);
  await assert.rejects(a.store('private', 'text'), { code: 'HOST_UNAVAILABLE' });
  await assert.rejects(secrets('../other').store('private', 'text'), { code: 'HOST_UNAVAILABLE' });
  assert.equal(fs.existsSync(dir), false);
});

test('corrupt data is preserved and storage failures never include the original exception', async t => {
  const { secrets, backend, file } = setup(t);
  const a = secrets(A);
  await a.store('sample-name', 'original');
  const events = [];
  a.onDidChange(e => events.push(e));
  backend.encryptString = () => { throw new Error('sample-name sample-text'); };
  await assert.rejects(a.store('sample-name', 'sample-text'), error => {
    assert.doesNotMatch(JSON.stringify(error.toPayload()), /sample-name|sample-text/);
    return true;
  });
  assert.deepEqual(events, []);
  assert.equal(await a.get('sample-name'), 'original');
  fs.writeFileSync(file(A), 'bad-file');
  await assert.rejects(a.delete('sample-name'), { code: 'HOST_UNAVAILABLE' });
  assert.equal(fs.readFileSync(file(A), 'utf8'), 'bad-file');
});

test('links and excessive payloads are rejected without following a path from an extension', async t => {
  const { secrets, open, dir, file, tmp } = setup(t);
  const app = open();
  for (const body of [null, { op: 'get', key: {} }, { op: 'store', key: '', value: 'y' },
    { op: 'store', key: 'x', value: 'y'.repeat(65_537) }, { op: 'list', key: 'x' }]) {
    assert.throws(() => app.handle(A, body), { code: 'INVALID_PAYLOAD' });
  }
  if (process.platform === 'win32') return;
  fs.mkdirSync(dir, { mode: 0o700 });
  const target = path.join(tmp, 'existing');
  fs.writeFileSync(target, 'keep');
  fs.symlinkSync(target, file(A));
  await assert.rejects(secrets(A).store('x', 'y'), { code: 'HOST_UNAVAILABLE' });
  assert.equal(fs.readFileSync(target, 'utf8'), 'keep');
});
