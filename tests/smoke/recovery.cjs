'use strict';
const assert = require('node:assert/strict');
const { desktop } = require('./desktop.cjs');

async function run({ evaluate, wait, click }) {
  const api = 'electronAPI.ext';
  const state = api + '.webviews.snapshot()';
  const restored = api + '.activationReport().then(r=>r.metrics.some(m=>m.reason==="onWebviewPanel:fixture.revive"))';
  await wait('el host', api + '.trees.snapshot().then(s=>s.revision>0)');
  assert.equal(await evaluate(api + '.executeCommand("fixture.revive.open",[]).then(r=>r.result)'), true);
  await wait('la primera libreta', state + '.then(s=>s.panels[0]?.title==="Libreta 1")');
  assert.equal(await evaluate(api + '.restartHost().then(s=>s.status)'), 'running');
  await wait('el serializador', restored);
  await wait('el estado recuperado', state + '.then(s=>s.panels[0]?.title==="Libreta 2")');
  const report = await evaluate(api + '.executeCommand("fixture.revive.report",[]).then(r=>r.result)');
  assert.deepEqual(report, { restored: [{ count: 1, note: 'borrador-de-prueba' }], received: [2] });
  await click('Cerrar Libreta 2');
  await wait('el cierre', state + '.then(s=>s.panels.length===0)');
  await evaluate(api + '.restartHost()');
  assert.equal(await evaluate(restored), false);
  assert.equal(await evaluate(state + '.then(s=>s.panels.length)'), 0);
  console.log('Recuperación del panel al reiniciar el host y olvido al cerrar OK');
}

desktop({ fixtures: ['revive'], setup() {}, run }).catch(error => { console.error(error); process.exitCode = 1; });
