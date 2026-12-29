'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

const ext = 'electronAPI.ext.';
const report = ext + 'executeCommand("fixture.interop.state",[])';
const close = ext + 'executeCommand("fixture.interop.close",[])';
const host = ext + 'hostState()';

async function variable(evaluate, wait, expected) {
  await evaluate(String.raw`(async()=> {
    const { id } = await electronAPI.terminalCreate({cols: 120, rows: 20});
    window.capture = "";
    window.pty = id;
    window.receive = electronAPI.terminalOnData(id, text => { window.capture += text; });
    electronAPI.terminalReady(id);
    electronAPI.terminalWrite(id, "printf 'VARIABLE=%s!\\n' \"$FORGE_FIXTURE\"\r");
  })()`);
  try {
    await wait('el entorno de la terminal', 'capture.includes(' + JSON.stringify('VARIABLE=' + expected + '!') + ')');
  } finally {
    await evaluate('receive.dispose(); electronAPI.terminalKill(pty); void 0');
  }
}

async function run({ evaluate, wait, key }, workspace) {
  await wait('la activación', ext + 'activationReport().then(s=>s.metrics.some(m=>m.id==="forge-tests.interop"))');
  const first = await evaluate(host);
  assert.equal(first.status, 'running');
  const summary = await evaluate(report);
  assert.equal(summary.ok, true);
  assert.deepEqual(summary.result, {
    self: true, optional: true, installed: ['forge-tests.interop', 'forge-tests.module'],
    peer: true, tabs: [], changes: [], operations: [],
  });
  await wait('el rechazo capturado', ext + 'health.snapshot().then(s=>s.logs.some(l=>l.message.includes("promesa rechazada")))');
  assert.ok(!JSON.stringify(await evaluate(ext + 'health.snapshot()')).includes('PRIVATE-TEST-REJECTION'));
  await variable(evaluate, wait, 'uno');
  console.log('Grafo ESM con await, reexportaciones, consulta opcional, exportaciones y rechazo asíncrono aislado OK');
  const activity = await evaluate(ext + 'health.snapshot().then(s=>s.activity.find(m=>m.id==="forge-tests.interop")?.areas)');
  assert.ok(activity.some(item => item.area === 'commands' && item.completed > 0 && item.failed === 0));
  const chord = ext + 'executeCommand("fixture.interop.chord",[true]).then(r=>r.result)';
  const prompt = `document.querySelector('footer[aria-label="Estado del editor"]')?.textContent.includes('Esperando otra tecla')`;
  await evaluate('document.activeElement?.blur()');
  await key('k', false, 2);
  await wait('el inicio de la secuencia', prompt);
  await key('Escape');
  await wait('cancelar con Escape', '!'+prompt);
  assert.equal(await evaluate(chord), 0);
  await key('k', false, 2);
  await wait('secuencia pendiente', prompt);
  await evaluate('document.querySelector("footer[aria-label] button").focus()');
  await wait('cancelar al cambiar de foco', '!'+prompt);
  await evaluate('document.activeElement.blur()');
  await key('k', false, 2);
  await key('s', false, 2);
  await wait('el atajo de la ventana', chord + '.then(v=>v===1)');
  const file = '[...document.querySelectorAll("aside *")].reverse().find(n=>n.textContent==="prueba.txt")';
  await wait('el archivo', '!!' + file);
  await evaluate(file + '.click()');
  await wait('la pestaña', report + '.then(s=>s.result.tabs.length===1)');
  await wait('Monaco', '!!window.monaco?.editor.getEditors()[0]?.getModel()');
  await evaluate('monaco.editor.getEditors()[0].focus()');
  await key('k', false, 2);
  await key('s', false, 2);
  await wait('la secuencia dentro de Monaco', chord + '.then(v=>v===2)');
  console.log('Atajo de dos pasos en la ventana y en el editor, con cancelación OK');
  const opened = (await evaluate(report)).result;
  assert.deepEqual(opened.tabs, [['prueba.txt', false, true, true]]);
  assert.deepEqual(opened.changes, [1, 0]);
  await evaluate('window.e=monaco.editor.getEditors()[0];e.executeEdits("qa",[{range:new monaco.Range(1,1,1,1),text:"a"}])');
  await wait('el texto pendiente', report + '.then(s=>s.result.tabs[0][1])');
  assert.equal((await evaluate(close)).result, false);
  await evaluate('e.getModel().undo()');
  await wait('la pestaña limpia', report + '.then(s=>!s.result.tabs[0][1])');
  await evaluate('e.executeEdits("qa",[{range:e.getModel().getFullModelRange(),text:"editado"}])');
  await wait('la revisión que se va a guardar', report + '.then(s=>s.result.tabs[0][1])');
  const save = await evaluate(ext + 'executeCommand("fixture.interop.save",[])');
  assert.deepEqual(save.result, { success: true, saved: ['antes', 'editado!'] });
  assert.equal(fs.readFileSync(path.join(workspace, 'prueba.txt'), 'utf8'), 'editado!');
  assert.equal(await evaluate('e.getValue()'), 'editado!');
  console.log('Edición antes de guardar y notificación del contenido escrito OK');
  assert.equal((await evaluate(close)).result, true);
  await wait('el evento de cierre', report + '.then(s=>s.result.tabs.length===0 && s.result.changes.at(-1)===1)');
  const start = JSON.stringify(path.join(workspace, 'nuevo.txt'));
  const end = JSON.stringify(path.join(workspace, 'nuevo 2.txt'));
  await evaluate('electronAPI.createFile(' + start + ')');
  await evaluate('electronAPI.renameItem(' + start + ',' + end + ')');
  await evaluate('electronAPI.deleteItem(' + end + ')');
  await wait('los eventos de archivo', report + '.then(s=>s.result.operations.length===6)');
  assert.deepEqual((await evaluate(report)).result.operations, [
    'creating nuevo.txt', 'created nuevo.txt', 'renaming', 'renamed nuevo 2.txt', 'deleting', 'deleted',
  ]);
  assert.equal((await evaluate(host)).generation, first.generation);
  await evaluate(ext + 'setEnabled("forge-tests.interop",false)');
  await variable(evaluate, wait, '');
  console.log('Pestañas, protección de cambios y variables de terminal por generación OK');
}

desktop({ fixtures: ['interop', 'module'], run, setup(workspace) {
  fs.writeFileSync(path.join(workspace, 'prueba.txt'), 'sin cambios\n');
} }).catch(error => { console.error(error); process.exitCode = 1; });
