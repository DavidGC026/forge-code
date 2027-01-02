'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

function setup(workspace) {
  const folder = path.join(workspace, '.vscode');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(workspace, 'tareas.txt'), 'uno\ndos\n');
  fs.writeFileSync(path.join(folder, 'tasks.json'), JSON.stringify({ version: '2.0.0', presentation: { reveal: 'never' },
    tasks: [{ label: 'Compilar', type: 'shell', command: 'printf x >> estado' },
      { label: 'Esperar', type: 'process', command: '/bin/sleep', args: ['90'] }] }));
  const program = '${workspaceFolder}/tareas.txt';
  // One adapter runs as a process and the other inside the extension.
  const configurations = ['Servidor', 'Cliente'].map((name, index) =>
    ({ name, type: 'forge-ensayo', request: 'launch', program, stopOnEntry: true, external: index === 0 }));
  const members = ['Servidor', 'Cliente'];
  fs.writeFileSync(path.join(folder, 'launch.json'), JSON.stringify({ version: '0.2.0', configurations, compounds: [
    { name: 'Todo', configurations: members, preLaunchTask: 'Compilar', stopAll: true },
    { name: 'Lento', configurations: members, preLaunchTask: 'Esperar' },
    { name: 'Incompleto', configurations: ['Servidor', 'Ausente'] },
  ] }));
}

async function run({ evaluate, wait, click, key }, workspace) {
  const snapshot = 'electronAPI.ext.debug.snapshot()';
  const select = label => 'document.querySelector("select[aria-label=\'' + label + '\']")';
  const panel = text => 'document.querySelector("aside").innerText.includes(' + JSON.stringify(text) + ')';
  const pick = (label, title) => evaluate('(() => { const el = ' + select(label) + '; el.value = [...el.options].find(o => o.textContent.includes(' +
    JSON.stringify(title) + ')).value; el.dispatchEvent(new Event("change", { bubbles: true })) })()');
  await click('Ejecutar');
  await wait('los conjuntos', '[...' + select('Configuración de depuración') + '?.options ?? []].some(o => o.textContent.includes("Todo · Conjunto"))');

  await pick('Configuración de depuración', 'Incompleto · Conjunto');
  await key('F5');
  await wait('el miembro que falta', snapshot + '.then(s => !s.sessions.length && s.error?.includes("Ausente"))');
  await pick('Configuración de depuración', 'Lento · Conjunto');
  await key('F5');
  // The task list names it too. The button only exists while it can be cancelled.
  await wait('la tarea previa', '!!document.querySelector("button[aria-label=\'Cancelar el inicio\']")');
  await key('F5', true);
  await wait('la cancelación', snapshot + '.then(s => !s.preparing && !s.sessions.length)');
  assert.equal(await evaluate('electronAPI.ext.executeCommand("fixture.debug.stats",[]).then(r => r.result.events.includes("initialize"))'), false);
  console.log('Conjunto incompleto rechazado y tarea previa cancelada con Mayús+F5 OK');

  await pick('Configuración de depuración', 'Todo · Conjunto');
  await key('F5');
  await wait('las dos sesiones', snapshot + '.then(s => s.sessions.length === 2 && s.sessions.every(i => i.phase === "paused" && i.group?.name === "Todo"))');
  assert.equal(fs.readFileSync(path.join(workspace, 'estado'), 'utf8'), 'x', 'la tarea previa se ejecuta una vez');
  await wait('el nombre del conjunto', panel('Conjunto · Todo'));
  await pick('Sesión activa', 'Cliente');
  await wait('el cliente activo', snapshot + '.then(s => s.session.name === "Cliente")');
  const child = await evaluate('electronAPI.ext.executeCommand("fixture.debug.child",["Proceso 42"]).then(r => r.result)');
  assert.equal(child.started, true);
  await wait('la sesión hija', '[...' + select('Sesión activa') + '.options].some(o => o.textContent.startsWith("↳ Proceso 42"))');
  const list = await evaluate(snapshot + '.then(s => s.sessions.map(i => [i.name, i.depth]))');
  assert.deepEqual(list, [['Servidor', 0], ['Cliente', 0], ['Proceso 42', 1]]);
  await wait('el botón del conjunto', '!!document.querySelector("[aria-label=\'Detener el conjunto (Mayús+F5)\']")');
  await key('F5', true);
  await wait('el cierre del conjunto', snapshot + '.then(s => !s.sessions.length && !s.session && !s.error)');
  console.log('Dos adaptadores de un conjunto, sesión hija y cierre conjunto OK');
}

desktop({ fixtures: ['debug', 'tasks'], setup, run }).catch(error => { console.error(error); process.exitCode = 1; });
