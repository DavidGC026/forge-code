'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { VscodeManifestReader } = require('../../dist-electron/extensions/infrastructure/vscode-manifest-reader.js');
const { decodeInstalledExtensionRecord } = require('../../dist-electron/extensions/infrastructure/json-extension-registry.js');
const { readProductIcons } = require('../../dist-electron/extensions/infrastructure/product-icon-reader.js');
const { fontGlyph, iconDefaults } = require('../../dist-electron/extensions/domain/product-icons.js');
const { IconRegistry, productTheme } = require('../../src/extensions/productIcons.ts');

const dir = path.join(__dirname, '../fixtures/extensions/host/symbols');
const manifest = new VscodeManifestReader().read(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
const entry = decodeInstalledExtensionRecord(manifest.id, { ...manifest, dir });

test('product icon themes and aliases survive installation and never send physical font paths', async () => {
  const data = readProductIcons(entry);
  const source = [{ enabled: true, productIcons: data }];
  assert.equal(data.themes.length, 1);
  assert.equal(data.themes[0].definitions.length, 3);
  assert.equal(data.defaults.definitions.length, 2);
  assert.match(data.themes[0].fonts[0], /^data:font\/woff;base64,/);
  assert.ok(!JSON.stringify(data).includes(dir));
  assert.equal(productTheme(source, null), undefined);
  assert.equal(productTheme(source, 'forge.rombo').label, 'Rombo lineal');
  const loaded = [];
  const registry = new IconRegistry(async value => {
    loaded.push(value);
    return { family: 'test', dispose: () => loaded.pop() };
  });
  await registry.apply(source, 'forge.rombo');
  assert.equal(loaded.length, 1);
  assert.deepEqual(registry.resolve('prueba-aprobada', name => name === 'check'), { family: 'test', glyph: '\ue002' });
  assert.deepEqual(registry.resolve('prueba-hito', () => false), { family: 'test', glyph: '\ue001' });
  await registry.apply(source, null);
  assert.equal(registry.resolve('prueba-aprobada', name => name === 'check'), 'check');
  source[0].enabled = false;
  await registry.apply(source, 'forge.rombo');
  assert.equal(registry.resolve('prueba-hito', () => false), undefined);
  assert.equal(loaded.length, 0);
});

test('theme changes discard late font loads and tolerate cycles and unreadable fonts', async () => {
  let release, disposed = 0;
  const registry = new IconRegistry(() => new Promise(resolve => {
    release = () => resolve({ family: 'late', dispose: () => disposed++ });
  }));
  const source = [{ enabled: true, productIcons: readProductIcons(entry) }];
  const pending = registry.apply(source, 'forge.rombo');
  const cyclic = [{ enabled: true, productIcons: { themes: [], defaults: {
    fonts: [], definitions: [['first', 'second'], ['second', 'first']],
  } } }];
  await registry.apply(cyclic, null);
  release();
  await pending;
  assert.equal(disposed, 1);
  assert.equal(registry.resolve('first', () => false), undefined);
  assert.equal(registry.resolve('check', () => true), 'check');
  const unavailable = new IconRegistry(async () => { throw Error('font unavailable'); });
  await unavailable.apply(source, 'forge.rombo');
  assert.equal(unavailable.resolve('check', () => true), 'check');
});

test('invalid glyphs, symlinked assets, outside paths and unsupported font files are skipped', t => {
  for (const raw of ['\\d800', '\\110000', 'word', '\n', '\\0', null, {}]) assert.equal(fontGlyph(raw), undefined);
  assert.deepEqual(iconDefaults({ 'bad name': { default: 'folder' } }), []);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-font-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.symlinkSync(path.join(dir, 'rombo.woff'), path.join(root, 'linked.woff'));
  fs.writeFileSync(path.join(root, 'bad.woff'), 'not a font'.repeat(10));
  const items = ['https://example.invalid/file.woff', '../unknown.woff', 'linked.woff', 'bad.woff'];
  const icons = items.map((fontPath, i) => ({ name: 'test' + i, value: { fontPath, fontCharacter: 'A' } }));
  const parsed = readProductIcons({ ...entry, dir: root, icons });
  assert.deepEqual(parsed.themes, []);
  assert.deepEqual(parsed.defaults.fonts, []);
});
