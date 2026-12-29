'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-pack-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (name, pkg) => {
    const target = path.join(root, name);
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify(pkg));
    return target;
  };
  const link = (from, to) => {
    const alias = path.join(root, to);
    fs.mkdirSync(path.dirname(alias), { recursive: true });
    fs.symlinkSync(from, alias, 'junction');
  };
  const stage = write('stage', {});
  const read = name => JSON.parse(fs.readFileSync(path.join(stage, 'node_modules', name, 'package.json'), 'utf8'));
  return { root, stage, write, read, link };
}

test('prepara dependencias con versiones distintas, pares, opcionales y ciclos sin copiar herramientas de desarrollo', async t => {
  const { stageDependencies } = await import('../../scripts/stage-dependencies.mjs');
  const { root, stage, write, read } = fixture(t);
  write('.', { dependencies: { a: '1', b: '1' }, devDependencies: { dev: '*' } });
  write('node_modules/a', { dependencies: { c: '1' }, optionalDependencies: { absent: '*' } });
  write('node_modules/b', { dependencies: { c: '2' }, peerDependencies: { '@scope/lib': '*' } });
  write('node_modules/a/node_modules/c', { version: '1.0.0', dependencies: { a: '1' } });
  write('node_modules/b/node_modules/c', { version: '2.0.0' });
  write('node_modules/dev', {});
  write('node_modules/@scope/lib', { version: '1.0.0' });
  const graph = stageDependencies(root, stage);
  assert.deepEqual(graph, { packages: 5, edges: 6 });
  assert.equal(read('c').version, '1.0.0');
  assert.equal(read('b/node_modules/c').version, '2.0.0');
  assert.equal(read('@scope/lib').version, '1.0.0');
  for (const name of ['dev', 'absent', 'a/node_modules/c']) assert.throws(() => read(name), /ENOENT/);
});

test('el empaquetado sigue el enlace de pnpm que usa cada consumidor sin elegir el primer nombre', async t => {
  const { stageDependencies } = await import('../../scripts/stage-dependencies.mjs');
  const { root, stage, write, read, link } = fixture(t);
  write('.', { dependencies: { app: '*' } });
  const base = 'node_modules/.pnpm/app@2.0.0/node_modules/';
  const app = write(base + 'app', { version: '2.0.0', dependencies: { lib: '^8.0.0' } });
  write('node_modules/.pnpm/lib@6.0.0/node_modules/lib', { version: '6.0.0' });
  const lib = write('node_modules/.pnpm/lib@8.0.0/node_modules/lib', { version: '8.0.0', exports: './main.js' });
  link(app, 'node_modules/app');
  link(lib, base + 'lib');
  stageDependencies(root, stage);
  assert.equal(read('lib').version, '8.0.0');
  assert.ok(!fs.lstatSync(path.join(stage, 'node_modules/app')).isSymbolicLink());
});

test('el empaquetado falla ante dependencias requeridas ausentes o externas al proyecto', async t => {
  const { stageDependencies } = await import('../../scripts/stage-dependencies.mjs');
  const { root, stage, write, link } = fixture(t);
  write('.', { dependencies: { required: '1' } });
  assert.throws(() => stageDependencies(root, stage), /Falta la dependencia/);
  link(write('outside', {}), 'node_modules/required');
  assert.throws(() => stageDependencies(root, stage), /fuera de node_modules/);
});
