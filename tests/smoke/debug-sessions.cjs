'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

const snapshot = 'electronAPI.ext.debug.snapshot()';

/** A reloaded window shows the previous list until the panel renews it.
 * Starting before that is ignored, so wait for the new keys on screen. */
async function openPanel({ evaluate, wait, click }) {
  const last = await evaluate(snapshot + '.then(s => s.choices.reduce((key, choice) => Math.max(key, choice.key), 0))');
  await click('Ejecutar');
  await wait('las configuraciones', '(() => { const el = document.querySelector("select[aria-label=\'Configuración de depuración\']");' +
    'return el?.disabled === false && el.options.length === 2 && Number(el.value) > ' + last + '; })()');
}

async function parallel({ evaluate, wait, click, key, insertText }) {
  const input = 'document.querySelector("input[aria-label=\'Evaluar expresión\']")';
  const output = 'document.querySelector("pre[aria-label=\'Salida del depurador\']").textContent';
  const choose = (label, value) => evaluate('(() => { const el = document.querySelector("select[aria-label=\'' + label + '\']");' +
    'el.value = [...el.options].find(option => ' + value + ').value; el.dispatchEvent(new Event("change", { bubbles: true })); })()');
  const active = () => evaluate('electronAPI.ext.executeCommand("fixture.debug.stats",[]).then(r => r.result.active)');
  const paused = count => snapshot + '.then(s => s.sessions.length === ' + count + ' && s.session?.phase === "paused")';
  await openPanel({ evaluate, wait, click });
  await click('Iniciar depuración (F5)');
  await wait('la primera pausa', paused(1));
  const first = await evaluate(snapshot + '.then(s => s.session.key)');
  await wait('la consola', input + '?.disabled === false');
  await evaluate(input + '.focus(); void 0');
  await insertText('línea');
  await key('Enter');
  await wait('la evaluación', output + '.includes("> línea")');
  await wait('la entrada libre', '!' + input + '.readOnly');
  await insertText('borra');
  // Monaco mounts after the pause. Showing the line must not redirect the keyboard to the file.
  await wait('la línea en pausa', '!!document.querySelector(".forge-debug-position")');
  await insertText('dor');
  assert.equal(await evaluate(input + '.value'), 'borrador');
  assert.equal(await evaluate('monaco.editor.getEditors()[0].getModel().getValue()'), 'uno\ndos\ntres\n');
  await choose('Configuración de depuración', 'option.textContent.startsWith("Proceso Node")');
  await click('Iniciar otra sesión');
  await wait('la segunda pausa', paused(2));
  assert.equal(await active(), 'Proceso Node');
  await wait('la consola de la segunda sesión', output + '.includes("café") && !' + output + '.includes("> línea")');
  assert.equal(await evaluate(input + '.value'), '');
  await choose('Sesión activa', 'Number(option.value) === ' + first);
  await wait('la consola de la primera sesión', output + '.includes("> línea") && ' + input + '.value === "borrador"');
  assert.equal(await active(), 'Revisar lista');
  await key('F5', true);
  await wait('la sesión restante', snapshot + '.then(s => s.sessions.length === 1 && s.session.key !== ' + first + ')');
  await wait('el selector retirado', '!document.querySelector("select[aria-label=\'Sesión activa\']")');
  assert.equal(await active(), 'Proceso Node');
  await key('F5', true);
  await wait('el cierre de ambas', snapshot + '.then(s => !s.sessions.length && !s.session)');
  console.log('Dos adaptadores en paralelo con consola, selección y cierre independientes OK');
}

async function run(page) {
  const { evaluate, wait, click, key, reload } = page;
  const openFile = async name => {
    const node = '[...document.querySelectorAll("aside *")].reverse().find(node => node.textContent === "' + name + '")';
    await wait(name, '!!' + node);
    await evaluate(node + '.click()');
    // Forge tracks the cursor, and F9 uses it, only once Monaco has mounted and taken focus.
    await wait('Monaco', '!!window.monaco?.editor.getEditors()[0]?.getModel()?.uri.path.endsWith("/' + name + '") && ' +
      '!!document.activeElement?.closest(".monaco-editor")');
  };
  const selectFile = async () => {
    await openFile('tareas.txt');
    await evaluate('window.editor=monaco.editor.getEditors()[0];editor.focus();editor.setPosition({lineNumber:2,column:1});void 0');
    await openPanel(page);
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
  await openFile('tareas.txt');
  await evaluate('monaco.editor.getEditors()[0].setPosition({lineNumber:3,column:1})');
  await openFile('notas.txt');
  await key('F9');
  await wait('un punto en la otra pestaña', snapshot + '.then(s => s.points.length === 1)');
  const { path: file, line } = await evaluate(snapshot + '.then(s => s.points[0])');
  assert.deepEqual([path.basename(file), line], ['notas.txt', 1]);
  assert.equal(await evaluate('electronAPI.ext.debug.request({action:"removeAll"})'), true);
  await reload();
  await wait('la limpieza final', snapshot + '.then(s=>s.available && !s.points.length)');
  console.log('F9 usa el cursor de la pestaña abierta OK');
  await parallel(page);
}

desktop({
  fixtures: ['debug'], run,
  setup(workspace) {
    for (const name of ['tareas.txt', 'notas.txt']) fs.writeFileSync(path.join(workspace, name), 'uno\ndos\ntres\n');
  },
}).catch(error => { console.error(error); process.exitCode = 1; });
