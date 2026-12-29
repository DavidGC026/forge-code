'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

async function run({ evaluate, wait }, workspace) {
  async function command(name) {
    const call = await evaluate('electronAPI.ext.executeCommand("fixture.web.' + name + '", [])');
    assert.equal(call.ok, true, JSON.stringify(call.error));
    return call.result;
  }
  assert.deepEqual(await command('report'), {
    worker: true, process: 'undefined', buffer: 'undefined', document: 'undefined',
    filesystem: false, network: false, id: 'forge-tests.browser', terminals: 0,
    ownerEvents: 0, previous: 0, global: '', active: '', version: 0,
  });
  console.log('Activación por browser y aislamiento del Worker OK');
  assert.equal(await command('write'), true);
  const bytes = [0, 37, 129, 255];
  assert.deepEqual([...fs.readFileSync(path.join(workspace, 'prueba.bin'))], bytes);
  assert.deepEqual(await command('read'), bytes);
  await wait('el archivo de texto', '[...document.querySelectorAll("aside *")].some(n => n.textContent === "página.txt")');
  await evaluate('[...document.querySelectorAll("aside *")].reverse().find(n => n.textContent === "página.txt").click()');
  await wait('el modelo', 'window.monaco?.editor.getEditors()[0]?.getValue() === "¡Hola!"');
  await wait('el texto activo', 'electronAPI.ext.executeCommand("fixture.web.report", []).then(r => r.result?.active === "¡Hola!")');
  const report = await command('report');
  assert.equal(report.ownerEvents, 1);
  const provider = await evaluate('electronAPI.ext.providers.snapshot().then(s => s.providers.find(p => p.kind === "hover"))');
  assert.equal(provider.owner, 'forge-tests.browser');
  const hover = await evaluate('electronAPI.ext.providers.provide(' + JSON.stringify({
    key: provider.key, version: report.version, uri: path.join(workspace, 'página.txt'),
    requestId: 10001, input: { position: { line: 0, character: 1 } },
  }) + ')');
  assert.deepEqual(hover?.value?.contents, ['Navegador · ¡Hola!']);
  assert.deepEqual((await evaluate('electronAPI.ext.executeCommand("fixture.link.state", [])')).result, []);
  console.log('Proveedor de lenguaje web y comando de Node simultáneos OK');
  console.log('Archivos binarios y eventos de documentos en el Worker OK');
  assert.equal(await command('quit'), true);
  await wait('la retirada del Worker sin respuesta',
    'electronAPI.ext.providers.snapshot().then(s => !s.providers.some(p => p.owner === "forge-tests.browser"))', 22000);
  assert.equal((await evaluate('electronAPI.ext.hostState()')).status, 'running');
  assert.equal((await evaluate('electronAPI.ext.executeCommand("fixture.web.report", [])')).ok, false);
  const commands = await evaluate('electronAPI.ext.hostCommands()');
  assert.ok(!commands.some(item => item.extensionId === 'forge-tests.browser'));
  const failures = await evaluate('electronAPI.ext.activationReport().then(s => s.failures)');
  assert.ok(failures.some(item => item.id === 'forge-tests.browser' && item.reason === 'host' && /responder/.test(item.message)));
  assert.deepEqual((await evaluate('electronAPI.ext.executeCommand("fixture.link.state", [])')).result, []);
  console.log('Retirada independiente del Worker sin respuesta OK');
  assert.equal((await evaluate('electronAPI.ext.restartHost()')).status, 'running');
  const state = await command('report');
  assert.equal(state.previous, 1);
  assert.equal(state.global, 'Árbol');
  assert.equal(state.active, '¡Hola!');
  await evaluate('electronAPI.ext.revokeWorkspaceTrust()');
  assert.equal((await evaluate('electronAPI.ext.executeCommand("fixture.web.report", [])')).ok, false);
  assert.deepEqual(await evaluate('electronAPI.ext.providers.snapshot().then(s => s.providers)'), []);
  console.log('Recuperación de estado y revocación de la confianza OK');
}

desktop({
  fixtures: ['browser', 'link'], run,
  setup(workspace) { fs.writeFileSync(path.join(workspace, 'página.txt'), '¡Hola!'); },
}).catch(error => { console.error(error); process.exitCode = 1; });
