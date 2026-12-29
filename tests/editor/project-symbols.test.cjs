'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { NativeSymbols } = require('../../dist-electron/lsp/project-symbols.js');
const { rankSymbols } = require('../../src/extensions/language/projectNavigation.ts');

function lab(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-symbols-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, 'proyecto');
  fs.mkdirSync(root);
  const file = path.join(root, 'definición #1.ts');
  const outside = path.join(tmp, 'externo.ts');
  for (const target of [file, outside]) fs.writeFileSync(target, 'class Prueba {}');
  const symbol = target => ({ name: 'Prueba', kind: 5, location: { uri: pathToFileURL(target).href,
    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 15 } } } });
  return { root, file, outside, symbol };
}

test('only existing local files in the current native workspace can be revealed', async t => {
  const { root, file, outside, symbol } = lab(t);
  let current = true;
  const index = new NativeSymbols(root, () => current);
  const items = await index.search({ query: 'pr' }, async q => {
    assert.equal(q, 'pr');
    return [symbol(file), symbol(outside), symbol(path.join(root, 'missing.ts')), { ...symbol(file), kind: 99 }, {}];
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 4);
  assert.equal(await index.reveal({ target: outside }), null);
  assert.equal(await index.reveal({ target: file }), fs.realpathSync(file));
  current = false;
  assert.equal(await index.reveal({ target: file }), null);
});

test('a symlink swapped after discovery cannot escape the native workspace', { skip: process.platform === 'win32' }, async t => {
  const { root, file, outside, symbol } = lab(t);
  const index = new NativeSymbols(root, () => true);
  await index.search({ query: '' }, async () => [symbol(file)]);
  fs.unlinkSync(file);
  fs.symlinkSync(outside, file);
  assert.equal(await index.reveal({ target: file }), null);
  assert.deepEqual(await index.search({ query: '' }, async () => [symbol(file)]), []);
});

test('superseded native searches cannot restore stale locations', async t => {
  const { root, file, symbol } = lab(t);
  const index = new NativeSymbols(root, () => true);
  let finish;
  const pending = index.search({ query: '' }, () => new Promise(done => { finish = done; }));
  await index.search({ query: 'new' }, async () => []);
  finish([symbol(file)]);
  assert.deepEqual(await pending, []);
  assert.equal(await index.reveal({ target: file }), null);
});

test('project matches are case-insensitive and merge duplicate locations', () => {
  const rows = ['sin', 'ParseTokens', 'PT', 'parseText', 'PT'].map(name => ({
    item: { name, uri: '/w/a', range: { startLine: 0, startCharacter: 3 } },
  }));
  const names = rankSymbols(rows, 'pt').map(({ item }) => item.name);
  assert.equal(names[0], 'PT');
  assert.deepEqual(names.slice(1).sort(), ['ParseTokens', 'parseText']);
});
