'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { ProfileConfig } = require('../../dist-electron/profile-config');

function profile(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-profile-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'config.json');
  return { root, file, store: new ProfileConfig(() => file) };
}

test('un registro ausente, ilegible o incompleto impide barrer instalaciones', t => {
  const { store, file } = profile(t);
  assert.equal(store.hasInventory([]), false);
  for (const value of ['bad json', 'null', '[]', '1']) {
    fs.writeFileSync(file, value);
    assert.deepEqual(store.read(), {});
    assert.equal(store.hasInventory([]), false);
    assert.throws(() => store.write({}), /conservó/);
    assert.equal(fs.readFileSync(file, 'utf8'), value);
  }
  fs.writeFileSync(file, JSON.stringify({ extensions: { 'Forge.Prueba': {} } }));
  assert.equal(store.hasInventory([]), false);
  assert.equal(store.hasInventory([{ id: 'forge.prueba' }]), true);
  assert.equal(store.hasInventory([{ id: 'different.ext' }]), false);
});

test('la escritura es privada y un fallo conserva el perfil anterior sin dejar temporales', t => {
  const { store, file, root } = profile(t);
  const initial = { extensions: {}, lastWorkspace: 'primero' };
  store.write(initial);
  assert.deepEqual(store.read(), initial);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0);
  const cyclic = {};
  cyclic.self = cyclic;
  assert.throws(() => store.write(cyclic));
  assert.deepEqual(store.read(), initial);
  assert.deepEqual(fs.readdirSync(root), ['config.json']);
});
