'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { recommend } = require('../../dist-electron/extensions/domain/recommendations.js');
const { projectRecommendations } = require('../../dist-electron/extensions/infrastructure/project-recommendations.js');

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-rec-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('se combinan recomendaciones de proyectos y exclusiones antes de limitar los resultados', () => {
  const all = Array.from({ length: 200 }, (_, i) => 'Test.Ext-' + i);
  const result = recommend([
    { source: 'local', data: { recommendations: ['Test.Ext-0', ...all] } },
    { source: 'other', data: { recommendations: ['test.ext-1'], unwantedRecommendations: ['TEST.EXT-0'] } },
  ], [{ id: 'test.ext-0', file: 'excluded' }]);
  assert.equal(result.items.length, 100);
  assert.deepEqual(result.items[0], { id: 'test.ext-1', reasons: ['local', 'other'] });
  assert.equal(result.items[99].id, 'test.ext-100');
  assert.equal(result.warnings.length, 1);
});

test('las recomendaciones rechazan identificadores y contenedores inválidos', () => {
  const result = recommend([{ source: 'project', data: { recommendations: ['https://example.com', '../path', 42, {}, 'forge.qa'],
    unwantedRecommendations: 'bad' } }], []);
  assert.deepEqual(result.items, [{ id: 'forge.qa', reasons: ['project'] }]);
  assert.equal(result.warnings.length, 2);
});

test('los dos archivos JSONC se leen localmente, sin ejecutar la configuración detectada', async t => {
  const root = workspace(t);
  assert.deepEqual(await projectRecommendations(root), { items: [], warnings: [] });
  for (const dir of ['.vscode', '.forge']) fs.mkdirSync(path.join(root, dir));
  fs.writeFileSync(path.join(root, '.forge/extensions.json'), '\uFEFF{ "recommendations": ["Demo.Task", "esbenp.prettier-vscode"], }');
  fs.writeFileSync(path.join(root, '.vscode/extensions.json'), '{ // personal\n "unwantedRecommendations": ["dbaeumer.vscode-eslint",], }');
  fs.writeFileSync(path.join(root, '.prettierrc'), '{}');
  fs.writeFileSync(path.join(root, 'eslint.config.js'), 'throw new Error("Do not run this")');
  const result = await projectRecommendations(root);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.items, [
    { id: 'demo.task', reasons: ['.forge/extensions.json'] },
    { id: 'esbenp.prettier-vscode', reasons: ['.forge/extensions.json', '.prettierrc'] },
  ]);
});

test('se omiten enlaces, archivos que exceden la cuota y documentos dañados sin exponer su contenido', async t => {
  const root = workspace(t);
  const outside = workspace(t);
  const secret = path.join(outside, 'extensions.json');
  fs.writeFileSync(secret, '{"recommendations":["outside.test"]}');
  fs.symlinkSync(outside, path.join(root, '.forge'), 'junction');
  fs.mkdirSync(path.join(root, '.vscode'));
  const config = path.join(root, '.vscode/extensions.json');
  for (const invalid of ['{SECRET', ' '.repeat(65537) + '{"recommendations":["too.large"]}']) {
    fs.writeFileSync(config, invalid);
    const result = await projectRecommendations(root);
    assert.deepEqual(result.items, []);
    assert.equal(result.warnings.length, 2);
    assert.doesNotMatch(result.warnings.join(' '), /SECRET/);
  }
  if (process.platform !== 'win32') {
    fs.unlinkSync(config);
    fs.symlinkSync(secret, config);
    fs.symlinkSync(secret, path.join(root, '.prettierrc'));
    assert.deepEqual((await projectRecommendations(root)).items, []);
  }
});
