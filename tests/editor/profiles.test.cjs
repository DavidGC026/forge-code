'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { ProfileCatalog, profileName, startupProfile } = require('../../dist-electron/profiles/catalog.js');
const { launchOptions } = require('../../dist-electron/profiles/launch.js');

function catalog(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-profile-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return new ProfileCatalog(root);
}

test('el perfil predeterminado no mueve datos y crear otro solo escribe el marcador', t => {
  const store = catalog(t);
  const config = path.join(store.root, 'forge-config.json');
  fs.writeFileSync(config, '{}');
  assert.equal(store.directory(store.select().id), store.root);
  assert.deepEqual(fs.readdirSync(store.root), ['forge-config.json']);
  const created = store.select('  Edicio\u0301n   QA ');
  assert.equal(created.name, 'Edición QA');
  assert.match(created.id, /^p-[0-9a-f]{32}$/);
  assert.deepEqual(store.select('EDICIÓN QA'), created);
  assert.equal(store.directory(created.id), path.join(store.root, 'forge-profiles', created.id));
  assert.deepEqual(fs.readdirSync(store.directory(created.id)), ['profile.json']);
  assert.equal(fs.readFileSync(config, 'utf8'), '{}');
  assert.deepEqual(new ProfileCatalog(store.root).list(), [store.select('Default'), created]);
  assert.throws(() => store.create('edición QA'), /Ya existe/);
  assert.throws(() => store.create('PREDETERMINADO'), /ya existe/);
});

test('la línea de comando acepta ambos formatos y no interpreta argumentos después del separador', () => {
  assert.equal(startupProfile(['--profile=David']), 'David');
  assert.equal(startupProfile(['--profile', 'CI (pruebas)', '--']), 'CI (pruebas)');
  assert.equal(startupProfile(['--', '--profile=Otro']), undefined);
  assert.equal(startupProfile(['--profile-directory=test']), undefined);
  assert.throws(() => startupProfile(['--profile']));
  for (const value of ['', '../otro', 'abc/def', 'algo\\otro', '--devtools', 'a\nb', 'a'.repeat(49), 5, {}, 'foo\u202eexe'])
    assert.throws(() => profileName(value));
});

test('el inventario ignora metadatos incoherentes y nunca sigue enlaces al elegir un perfil', t => {
  const store = catalog(t);
  const a = store.create('A');
  const b = store.create('B');
  const dir = store.directory(a.id);
  const marker = path.join(store.directory(b.id), 'profile.json');
  fs.writeFileSync(marker, JSON.stringify({ name: 'C' }));
  assert.throws(() => store.select('B'));
  assert.throws(() => store.directory('..'));
  fs.renameSync(dir, dir + '.extra');
  fs.symlinkSync(dir + '.extra', dir, 'junction');
  assert.throws(() => store.select('A'));
  assert.deepEqual(store.list(), [store.select()]);
  const parent = path.dirname(dir);
  fs.renameSync(parent, parent + '.extra');
  fs.symlinkSync(parent + '.extra', parent, 'junction');
  assert.throws(() => store.create('Otro'));
});

test('cada raíz tiene su inventario y se acota el número de perfiles', t => {
  const a = catalog(t);
  const b = catalog(t);
  for (let i = 0; i < 64; i++) a.create('qa ' + i);
  assert.equal(a.list().length, 65);
  assert.throws(() => a.create('extra'), /64 perfiles/);
  assert.equal(b.list().length, 1);
  assert.equal(a.select('QA 3').name, 'qa 3');
});

test('abrir un perfil prepara argumentos explícitos y conserva la restricción de extensiones', t => {
  const store = catalog(t);
  const options = { root: store.root, application: '/src/forge', executable: '/bin/forge',
    platform: 'linux', packaged: false, disabled: true, environment: { ELECTRON_RUN_AS_NODE: '1', LANG: 'es' } };
  const launch = launchOptions(store.create('Proyecto 1'), options);
  assert.deepEqual(launch.args, [options.application, '--user-data-dir=' + store.root, '--focus-profile',
    '--profile=Proyecto 1', '--disable-extensions']);
  assert.deepEqual(launch.env, { LANG: 'es' });
  const executable = path.join(store.root, 'usr', 'forge');
  const image = path.join(store.root, 'Forge Code.AppImage');
  fs.writeFileSync(image, 'test');
  const app = launchOptions(store.select(), { ...options, executable, packaged: true, disabled: false,
    environment: { APPIMAGE: image, APPDIR: store.root, OWD: '/foo', ARGV0: 'old' } });
  assert.equal(app.executable, image);
  assert.deepEqual(app.env, {});
  assert.deepEqual(app.args, ['--user-data-dir=' + store.root, '--focus-profile']);
});
