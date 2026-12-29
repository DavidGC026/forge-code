'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

async function run({ evaluate, wait, click, key, reload }) {
  const snapshot = 'electronAPI.ext.debug.snapshot()';
  const selectFile = async () => {
    await wait('tareas.txt', '[...document.querySelectorAll("aside *")].some(node => node.textContent === "tareas.txt")');
    await evaluate('[...document.querySelectorAll("aside *")].reverse().find(node => node.textContent === "tareas.txt").click()');
    await wait('Monaco', '!!window.monaco?.editor.getEditors()[0]?.getModel()');
    await evaluate('window.editor=monaco.editor.getEditors()[0];editor.focus();editor.setPosition({lineNumber:2,column:1});void 0');
    await click('Ejecutar');
    await wait('las configuraciones', snapshot + '.then(s => s.choices.length === 2 && !s.loading)');
  };
  await selectFile();
  await key('F9');
  await wait('el punto de interrupción', '!!document.querySelector(".forge-breakpoint")');
  await reload();
  await wait('el punto guardado', snapshot + '.then(s => s.points.some(p => p.line === 2 && !p.verified))');
  await selectFile();
  await wait('el margen restaurado', '!!document.querySelector(".forge-breakpoint")');
  await key('F5');
  await wait('la pausa y la verificación', snapshot + '.then(s => s.session?.phase === "paused" && s.points[0]?.verified)');
  console.log('Puntos restaurados al recargar y verificados por el adaptador OK');
  await key('F5', true);
  await wait('el cierre', snapshot + '.then(s => !s.session)');
  assert.equal(await evaluate('electronAPI.ext.debug.request({action:"removeAll"})'), true);
  await reload();
  await wait('el borrado persistente', snapshot + '.then(s=>s.available && !s.points.length)');
  console.log('Limpieza de los puntos OK');
}

desktop({
  fixtures: ['debug'], run,
  setup(workspace) { fs.writeFileSync(path.join(workspace, 'tareas.txt'), 'uno\ndos\ntres\n'); },
}).catch(error => { console.error(error); process.exitCode = 1; });
