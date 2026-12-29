'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

async function run({ evaluate, wait, click, key }) {
  await wait('tareas.txt', '[...document.querySelectorAll("aside *")].some(node => node.textContent === "tareas.txt")');
  await evaluate('[...document.querySelectorAll("aside *")].reverse().find(node => node.textContent === "tareas.txt").click()');
  await wait('Monaco sin red', '!!window.monaco?.editor.getEditors()[0]?.getModel()');
  await evaluate('window.editor = monaco.editor.getEditors()[0]; editor.focus(); editor.setPosition({lineNumber:2,column:1});void 0');
  await click('Ejecutar');
  await wait('las configuraciones', 'electronAPI.ext.debug.snapshot().then(s => s.choices.length === 2 && !s.loading)');
  await key('F9');
  await wait('el punto de interrupción', '!!document.querySelector(".forge-breakpoint")');
  await key('F5');
  await wait('la pausa', '!!document.querySelector(".forge-debug-position") && editor.getPosition().lineNumber === 2');
  await click('Expandir tarea');
  await wait('las variables', 'document.querySelector("aside").innerText.includes("pendiente")');
  await key('F10');
  await wait('el avance', 'editor.getPosition().lineNumber === 3 && editor.getSelection().isEmpty()');
  await key('F5', true);
  await wait('el cierre', 'electronAPI.ext.debug.snapshot().then(s => !s.session && s.output.includes("código 0"))');
  console.log('Depuración, margen y variables OK');
  await click('Expandir Lista de tareas');
  await click('Probar Publicar');
  await wait('el fallo', 'document.querySelector("aside").innerText.includes("Queda una tarea pendiente")');
  await click('Limpiar resultados');
  await wait('la limpieza', '!document.querySelector("aside").innerText.includes("Queda una tarea pendiente")');
  console.log('Descubrimiento, ejecución y limpieza de pruebas OK');
  const runningTests = 'electronAPI.ext.executeCommand("fixture.tests.stats",[]).then(r=>r.result)';
  await click('Ejecutar de forma continua · Escribir pruebas');
  await wait('el seguimiento', 'document.querySelector("aside").innerText.includes("Ejecución continua activa")');
  await evaluate('editor.executeEdits("qa",[{range:new monaco.Range(1,1,1,1),text:"a"}])');
  await wait('la ejecución tras editar', runningTests + '.then(s=>s.runs.length === 3)');
  assert.deepEqual(await evaluate(runningTests + '.then(s=>s.runs[2])'), ['first']);
  await click('Detener pruebas de Taller');
  await wait('la cancelación del perfil', runningTests + '.then(s=>s.stopped === 1)');
  // Another native window may have focus. Target the exact model edited
  // above, so this assertion cannot send Undo to the window in front.
  assert.equal(await evaluate('editor.getValue().startsWith("aTODO")'), true);
  await evaluate('editor.getModel().undo()');
  await wait('el documento original', 'editor.getValue().startsWith("TODO")');
  await click('Limpiar resultados');
  await wait('la limpieza posterior', 'electronAPI.ext.tests.snapshot().then(s=>s.controllers[0].items.every(i=>i.state==="idle"))');
  assert.equal(await evaluate(runningTests + '.then(s=>s.runs.length)'), 3);
  console.log('Ejecución continua tras editar, selección individual y cancelación OK');
  await click('Ejecutar Tarea configurada');
  await wait('la resolución en la extensión', 'electronAPI.ext.tasks.snapshot().then(s => s.runs[0]?.status === "success")');
  const stats = await evaluate('electronAPI.ext.executeCommand("fixture.tasks.stats",[])');
  assert.ok(stats.result.events.includes('inicio proyecto'));
  assert.equal(stats.result.count, 5);
  assert.equal(await evaluate('electronAPI.ext.tasks.snapshot().then(s => s.runs.length)'), 1);
  console.log('Resolución de tasks.json por una extensión con una sola ejecución visible OK');
  await click('Ejecutar Revisión');
  await click('1 problema');
  await wait('el aviso', 'document.body.innerText.includes("Falta publicar")');
  await evaluate('[...document.querySelectorAll("button")].find(el => el.innerText.startsWith("Falta publicar")).click()');
  await wait('el rango correcto', 'editor.getSelection().startLineNumber === 3 && editor.getModel().getValueInRange(editor.getSelection()) === "TODO"');
  await click('Ejecutar Revisión');
  await wait('la segunda ejecución', 'electronAPI.ext.tasks.snapshot().then(s => s.runs[0]?.problems === 0)');
  assert.deepEqual(await evaluate('electronAPI.ext.diagnostics.snapshot().then(s => s.groups)'), []);
  console.log('Tareas, problemas y navegación al código OK');
  assert.equal(await evaluate('electronAPI.ext.revokeWorkspaceTrust().then(s=>s.state)'), 'restricted');
  for (const family of ['tasks', 'tests', 'debug']) {
    const result = await evaluate('electronAPI.ext.executeCommand("fixture.' + family + '.direct",[])');
    assert.equal(result.ok, false);
    assert.match(result.error.message, /confianza/);
  }
  console.log('Modo restringido y comandos directos OK');
}

desktop({
  fixtures: ['tasks', 'testing', 'debug'], run,
  setup(workspace) {
    fs.mkdirSync(path.join(workspace, '.vscode'));
    fs.writeFileSync(path.join(workspace, '.vscode/tasks.json'), JSON.stringify({
      version: '2.0.0', tasks: [{ type: 'ensayo', id: 'proyecto', label: 'Tarea configurada', presentation: { reveal: 'never' } }],
    }));
    fs.writeFileSync(path.join(workspace, 'tareas.txt'), 'TODO escribir pruebas\nYa revisado\nTODO publicar\n');
  },
}).catch(error => { console.error(error); process.exitCode = 1; });
