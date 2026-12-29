'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

async function run({ evaluate, wait, click, secondWindow }) {
  const invoke = (command, ...args) => evaluate('electronAPI.ext.executeCommand("fixture.webview.' + command + '",' + JSON.stringify(args) + ')');
  const report = 'electronAPI.ext.executeCommand("fixture.webview.report",[]).then(r=>r.result)';
  await wait('la carpeta', '[...document.querySelectorAll("aside *")].some(node => node.textContent === "ejemplo.txt")');
  assert.equal((await invoke('open')).result, true);
  await wait('el script y el mensaje de apertura', report + '.then(s=>s.messages.length === 2)');
  const tabs = 'electronAPI.ext.executeCommand("fixture.webview.tabs",[]).then(r=>r.result)';
  await wait('la pestaña web activa', tabs + '.then(s=>s?.some(t=>t[1] && t[2]==="fixture.webview"))');
  const { messages } = await evaluate(report);
  assert.deepEqual(messages.find(m => m.kind === 'ready'), {
    kind: 'ready', count: 1, single: true, own: true, outside: false, network: false,
    origin: 'forge-view:', isolated: true, nonce: true,
  });
  assert.deepEqual(messages.find(m => m.kind === 'echo').value, { copy: 'recibido' });
  assert.equal(await evaluate('typeof window.acquireVsCodeApi'), 'undefined');
  assert.equal(await evaluate('document.body.innerText.includes("FORGE / LAB")'), false);
  console.log('Aislamiento, CSP, rutas y mensajes de la vista OK');
  assert.equal((await invoke('lock')).ok, true);
  const lock = `document.querySelector('[aria-label="Desbloquear grupo de editores"]')`;
  await wait('el candado del grupo', '!!' + lock);
  assert.equal((await invoke('showText')).ok, true);
  await wait('la pestaña de texto en segundo plano', tabs +
    '.then(s=>s?.some(t=>!t[1] && t[2]==="text") && s.some(t=>t[1] && t[2]==="fixture.webview"))');
  const other = await secondWindow();
  try { assert.equal(await other.evaluate('!!' + lock), false); }
  finally { await other.evaluate('electronAPI.close();void 0').catch(()=>undefined); other.close(); }
  await click('Desbloquear grupo de editores');
  await wait('desbloqueo', '!' + lock);
  console.log('Grupo bloqueado por extensión, pestañas tipadas y aislamiento por ventana OK');
  await evaluate('[...document.querySelectorAll("aside *")].reverse().find(node => node.textContent === "ejemplo.txt").click()');
  await wait('la pestaña de texto', '!!window.monaco?.editor.getEditors()[0]?.getModel()');
  await wait('la ocultación de la vista', report + '.then(s=>s.events.some(e=>!e[0] && !e[1]))');
  await wait('cambio de pestaña activa', tabs + '.then(s=>s?.some(t=>t[1] && t[2]==="text") && s.some(t=>!t[1] && t[2]==="fixture.webview"))');
  assert.equal((await invoke('send', 'oculto')).result, false);
  await click('Muestras · 1');
  await wait('la recuperación del estado', report + '.then(s=>s.messages.some(m=>m.count === 2))');
  await click('Cerrar Muestras · 2');
  await wait('el cierre de la vista', report + '.then(s=>s.disposed === 1)');
  assert.equal((await invoke('open', false)).result, false);
  await wait('la vista estática', 'electronAPI.ext.webviews.snapshot().then(s=>s.panels.length===1 && !s.panels[0].loading && !s.panels[0].error)');
  assert.equal((await invoke('send', 'desactivado')).result, false);
  assert.equal((await evaluate(report)).messages.length, 3);
  assert.equal((await invoke('open', true, true)).result, true);
  await wait('la vista retenida', report + '.then(s=>s.messages.length === 5)');
  await click('ejemplo.txt');
  await wait('la vista en segundo plano', '!document.querySelector("[data-webview]")');
  assert.equal((await invoke('send', 'retenido')).result, true);
  await wait('la entrega en segundo plano', report + '.then(s=>s.messages.some(m=>m.value==="retenido"))');
  console.log('Retención, estado, cierre y vista sin scripts OK');
  const side = 'electronAPI.ext.executeCommand("fixture.webside.report",[]).then(r=>r.result)';
  assert.equal(await evaluate('electronAPI.ext.activationReport().then(r=>r.metrics.some(e=>e.id==="forge-tests.webside"))'), false);
  await evaluate('[...document.querySelectorAll("button")].find(el=>el.textContent.trim()==="Bitácora").click()');
  await wait('la activación de la vista', 'electronAPI.ext.activationReport().then(r=>r.metrics.some(e=>e.reason==="onView:fixture.webBook"))');
  await wait('el primer render lateral', side + '.then(s=>s.visits.length===1)');
  await evaluate('[...document.querySelectorAll("button")].find(el=>el.textContent.trim()==="Explorador").click()');
  await click('Registro');
  await wait('el render del Explorador', side + '.then(s=>s.visits.length===2)');
  await evaluate('electronAPI.ext.executeCommand("fixture.webside.show",["fixture.webBook"])');
  await wait('la solicitud de mostrar la vista', side + '.then(s=>s.visits.length===3)');
  const result = await evaluate(side);
  assert.deepEqual(result.resolved, ['fixture.webBook', 'fixture.webMini']);
  assert.deepEqual(result.visits.at(-1), ['fixture.webBook', 2]);
  assert.equal(await evaluate('document.querySelector("[role=tab][aria-selected=true]").textContent'), 'ejemplo.txt');
  console.log('Activación lateral, Explorador y estado de la vista OK');
  assert.equal(await evaluate('electronAPI.ext.revokeWorkspaceTrust().then(s=>s.state)'), 'restricted');
  await wait('la limpieza de paneles', 'electronAPI.ext.webviews.snapshot().then(s=>!s.panels.length)');
  assert.match((await invoke('open')).error.message, /confianza/);
  console.log('Revocación y bloqueo de vistas OK');
}

desktop({ fixtures: ['webview', 'webside'], run, setup: workspace => {
  fs.writeFileSync(path.join(workspace, 'ejemplo.txt'), 'ejemplo\n');
} }).catch(error => { console.error(error); process.exitCode = 1; });
