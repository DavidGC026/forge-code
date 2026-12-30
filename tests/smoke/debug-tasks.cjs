'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

function setup(workspace) {
  const folder = path.join(workspace, '.vscode');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(workspace, 'tareas.txt'), 'uno\ndos\n');
  const tasks = [
    { label: 'Configurar', type: 'ensayo', id: 'previa' },
    { label: 'Compilar', group: { kind: 'build', isDefault: true }, type: 'shell',
      command: 'printf inicio > estado', dependsOn: 'Configurar' },
    { label: 'Cerrar', type: 'shell', command: 'printf final >> estado' },
    { label: 'Fallar', type: 'shell', command: 'exit 7' },
    { label: 'Esperar', type: 'process', command: '/bin/sleep', args: ['90'] },
  ];
  fs.writeFileSync(path.join(folder, 'tasks.json'), JSON.stringify({ version: '2.0.0', tasks, presentation: { reveal: 'never' } }));
  const configurations = ['Fallar', 'Esperar', '${defaultBuildTask}'].map((preLaunchTask, index) => ({
    name: ['Fallo previo', 'Cancelar preparación', 'Compilar y depurar'][index],
    type: 'forge-ensayo', program: '${workspaceFolder}/tareas.txt', request: 'launch',
    preLaunchTask, postDebugTask: 'Cerrar', stopOnEntry: true,
  }));
  fs.writeFileSync(path.join(folder, 'launch.json'), JSON.stringify({ version: '0.2.0', configurations }));
}

async function run({ evaluate, wait, click, key }, workspace) {
  const session = 'electronAPI.ext.debug.snapshot()';
  const stats = () => evaluate('electronAPI.ext.executeCommand("fixture.debug.stats",[]).then(r=>r.result)');
  const task = 'electronAPI.ext.tasks.snapshot()';
  const file = path.join(workspace, 'estado');
  await click('Ejecutar');
  const select = 'document.querySelector("select[aria-label=\'Configuración de depuración\']")';
  const choose = async title => {
    // The selector stays available during a session. The label of the start
    // button tells when the window has received the end of the previous one.
    await wait('el inicio disponible', 'document.querySelector("button[aria-label=\'Iniciar depuración (F5)\']")?.disabled === false');
    await evaluate('(() => { const el = ' + select + '; el.value = [...el.options].find(o => o.textContent.startsWith(' +
      JSON.stringify(title + ' · Proyecto') + ')).value; el.dispatchEvent(new Event("change",{bubbles:true})) })()');
    await key('F5');
  };
  await choose('Fallo previo');
  await wait('el fallo de compilación', 'document.querySelector("aside").innerText.includes("previa «Fallar»")');
  assert.equal(await evaluate(task + '.then(s=>s.runs[0].code)'), 7);
  assert.equal((await stats()).events.includes('initialize'), false);
  assert.equal(fs.existsSync(file), false);
  await choose('Cancelar preparación');
  await wait('la tarea previa', 'document.querySelector("aside").innerText.includes("Tarea previa · Esperar")');
  await key('F5', true);
  await wait('la interrupción', session + '.then(s => !s.session && s.error?.includes("Esperar"))');
  await wait('el proceso detenido', task + '.then(s=>s.runs[0].status === "cancelled")');
  assert.equal((await stats()).events.includes('initialize'), false);
  assert.equal(fs.existsSync(file), false);
  console.log('Depuración bloqueada por salida 7 y cancelación de una tarea previa con Mayús+F5 OK');
  await choose('Compilar y depurar');
  await wait('la pausa tras compilar', session + '.then(s=>s.session?.phase === "paused")');
  assert.equal(fs.readFileSync(file, 'utf8'), 'inicio');
  assert.ok(await evaluate('electronAPI.ext.executeCommand("fixture.tasks.stats",[]).then(r=>r.result.events.includes("inicio previa"))'));
  await key('F5', true);
  await wait('la tarea posterior', task + '.then(s=>s.runs[0]?.name === "Cerrar" && s.runs[0].status === "success")');
  await wait('el cierre de la sesión', session + '.then(s=>!s.session && !s.error)');
  assert.equal(fs.readFileSync(file, 'utf8'), 'iniciofinal');
  console.log('Compilación predeterminada con proveedor, sesión de depuración y tarea de cierre OK');
}

desktop({ fixtures: ['debug', 'tasks'], setup, run }).catch(error => { console.error(error); process.exitCode = 1; });
