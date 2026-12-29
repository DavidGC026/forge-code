'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const { pathToFileURL } = require('node:url');
const { loadLocalModule } = require('../../dist-electron/extension-host/local-loader.js');
const { createOwnerIndex, installVscodeModuleHook } = require('../../dist-electron/extension-host/module-loader.js');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-esm #'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (name, content) => {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  };
  const root = path.join(dir, 'a');
  const load = (text, workspace) => loadLocalModule(put('a/main.mjs', text), root, workspace);
  return { root, dir, put, load };
}

test('async module graph preserves live bindings, cycles, export star and namespace identity', async t => {
  const { put, load, root } = setup(t);
  put('a/package.json', '{"type":"module"}');
  put('a/counter.js', `
    import { start } from './start.mjs';
    export let n = await Promise.resolve(start());
    export function increment() { n++; }
  `);
  put('a/start.mjs', `
    import { n } from './counter.js';
    export function start() { return 41; }
    export function read() { return n; }
  `);
  put('a/public.mjs', 'export * from "./counter.js"; export { read } from "./start.mjs";');
  const mod = await load(`
    import * as counter from './counter.js';
    import { n, read, increment } from './public.mjs';
    export const first = read();
    increment();
    const [a, b] = await Promise.all([import('./counter.js'), import('./counter.js')]);
    export const same = a === b && a === counter;
    export const current = n;
    export const info = [import.meta.url, import.meta.filename, import.meta.dirname, import.meta.resolve('./public.mjs')];
  `);
  assert.equal(mod.first, 41);
  assert.equal(mod.current, 42);
  assert.equal(mod.same, true);
  const main = path.join(root, 'main.mjs');
  assert.deepEqual(mod.info, [pathToFileURL(main).href, main, root, pathToFileURL(path.join(root, 'public.mjs')).href]);
});

test('vscode imports belong to the calling extension, including default and dynamic imports from dependencies', async t => {
  const { dir, put } = setup(t);
  const descriptors = ['a', 'b'].map(id => ({ id, dir: path.join(dir, id) }));
  const apis = { a: { id: 'a' }, b: { id: 'b' } };
  const off = installVscodeModuleHook({ moduleSystem: Module, ownerIndex: createOwnerIndex(descriptors), apiFor: id => apis[id] });
  t.after(off);
  const result = await Promise.all(descriptors.map(async d => {
    put(d.id + '/node_modules/@test/lib/package.json', JSON.stringify({
      type: 'module', exports: { './entry': { import: './lib.js', require: './wrong.cjs' } },
    }));
    put(d.id + '/node_modules/@test/lib/wrong.cjs', 'throw Error("wrong branch");');
    put(d.id + '/node_modules/@test/lib/lib.js', 'import api from "vscode"; export const owner = api.id;');
    put(d.id + '/c.cjs', 'module.exports = { n: 5 };');
    const file = put(d.id + '/m.mjs', `
      import c, {n} from './c.cjs';
      import { owner } from '@test/lib/entry';
      const api = await import('vscode');
      export default [owner, api.id, api.default, c.n + n];
    `);
    return (await loadLocalModule(file, d.dir)).default;
  }));
  assert.deepEqual(result, [['a', 'a', apis.a, 10], ['b', 'b', apis.b, 10]]);
});

test('module graph blocks direct and linked escapes, oversized imports and untrusted project code', async t => {
  const { load, put, dir, root } = setup(t);
  const main = put('outside/tool.mjs', 'export default 12;');
  await assert.rejects(load('import "../outside/tool.mjs";'), /fuera/);
  if (process.platform !== 'win32') {
    fs.symlinkSync(main, path.join(root, 'link.mjs'));
    await assert.rejects(load('import "./link.mjs";'), /fuera/);
  }
  const expr = 'export const n = (await import(' + JSON.stringify(pathToFileURL(main).href) + ')).default';
  await assert.rejects(load(expr), /fuera/);
  assert.equal((await load(expr, path.join(dir, 'outside'))).n, 12);
  await assert.rejects(load('await import("https://example.invalid/a.js")'), /Protocolo/);
  fs.truncateSync(put('a/huge.mjs', ''), 8 * 1024 * 1024 + 1);
  await assert.rejects(load('import "./huge.mjs"'), /demasiado grande/);
});

test('a failed CJS child never causes its parent to run twice and failed ESM activation can be retried', async t => {
  const { load, put, root } = setup(t);
  const marker = path.join(root, 'calls');
  put('a/child.cjs', 'throw Object.assign(new Error("bad child"), {code:"ERR_REQUIRE_ESM"});');
  const parent = put('a/m.js', 'require("fs").appendFileSync(' + JSON.stringify(marker) + ', "1"); require("./child.cjs")');
  assert.throws(() => loadLocalModule(parent, root), /bad child/);
  assert.equal(fs.readFileSync(marker, 'utf8'), '1');
  await assert.rejects(load('await Promise.reject(new Error("not ready"));'), /not ready/);
  assert.equal((await load('export const ready = await Promise.resolve(true)')).ready, true);
});
