'use strict';
const assert = require('node:assert/strict');
const { desktop } = require('./desktop.cjs');

async function run({ evaluate, wait, click, reload, insertText }) {
  const text = 'document.querySelector("dialog")?.innerText';
  const snapshot = 'electronAPI.ext.health.snapshot()';
  await wait('la barra de actividad', '!!document.querySelector("[title=Extensiones]")');
  await evaluate('document.querySelector("[title=Extensiones]").click()');
  await wait('la detención por fallos consecutivos', 'electronAPI.ext.hostState().then(s => s.status === "disabled")', 30000);
  await click('Diagnóstico de extensiones');
  await wait('los fallos compartidos', text + '?.includes("Se detuvieron los reinicios") && ' + text + '?.includes("Proceso detenido")');
  const incidents = await evaluate(snapshot + '.then(s => s.incidents)');
  assert.deepEqual(incidents.map(i => i.kind), ['restart', 'restart', 'restart', 'disabled']);
  assert.ok(incidents.every(i => !i.id));
  await evaluate('document.querySelector("dialog button[aria-label=Cerrar]").click()');
  await click('Entrar en modo seguro');
  await wait('el modo seguro', 'electronAPI.ext.safeModeStatus().then(s => s.active)');
  await click('Deshabilitar crasher');
  await wait('el cambio de inventario', 'electronAPI.ext.list().then(s => s.extensions.some(e => e.id === "forge-tests.crasher" && !e.enabled))');
  await click('Salir y reiniciar el proceso');
  await wait('la recuperación', 'electronAPI.ext.activationReport().then(s => s.metrics.some(m => m.id === "forge-tests.status"))');
  await wait('el aviso de API', snapshot + '.then(s => s.entries.some(e => e.id === "forge-tests.unsupported" && e.missing.some(m => m.api === "window.registerTerminalLinkProvider")))');
  await click('Diagnóstico de extensiones');
  await wait('el filtro de diagnóstico', '!!document.querySelector("dialog input")');
  await evaluate('document.querySelector("dialog input").focus()');
  await insertText('registerTerminalLinkProvider');
  await wait('la selección por API', 'document.querySelectorAll("dialog li button[aria-pressed]").length === 1');
  await click('Diagnóstico de forge-tests.unsupported');
  await wait('el detalle de API', text + '?.includes("vscode.window.registerTerminalLinkProvider")');
  await wait('el registro de sesión', snapshot + '.then(s => s.logs.some(l => l.id === "forge-tests.unsupported" && l.level === "error"))');
  const duration = await evaluate('electronAPI.ext.activationReport().then(s => s.metrics.find(m => m.id === "forge-tests.status")?.durationMs)');
  const count = await evaluate(snapshot + '.then(s => s.entries.find(e => e.id === "forge-tests.unsupported").missing.find(m => m.api === "window.registerTerminalLinkProvider").calls)');
  assert.ok(Number.isFinite(duration) && duration >= 0 && count > 0);
  console.log('FORGE_TEST_HEALTH ' + JSON.stringify({ duration, count, incidents: incidents.length }));
  await reload();
  await evaluate('if (!document.querySelector("input[aria-label=\'Buscar extensiones\']")) document.querySelector("[title=Extensiones]").click()');
  assert.deepEqual(await evaluate(snapshot + '.then(s => s.incidents)'), incidents);
  await click('Diagnóstico de extensiones');
  await click('Borrar historial');
  await click('Confirmar borrado');
  await wait('el borrado del historial', snapshot + '.then(s => !s.incidents.length && !s.entries.length)');
  console.log('Diagnóstico de API, fallo del proceso y recuperación en modo seguro OK');
}
desktop({ fixtures: ['crasher', 'status', 'unsupported'], setup() {}, run }).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
