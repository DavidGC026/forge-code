'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

function setup(workspace) {
  fs.mkdirSync(path.join(workspace, '.vscode'));
  fs.writeFileSync(path.join(workspace, 'número.txt'), 'uno\ndos\n');
  const tasks = [
    { label: 'Primera', type: 'process', command: '/bin/sh',
      args: ['-c', 'printf "%s" "$PRUEBA" > orden'], options: { env: { PRUEBA: 'uno en español' } } },
    { label: 'Segunda', type: 'shell', command: 'printf " · dos" >> orden' },
    { label: 'Serie', dependsOn: ['Primera', 'Segunda'], dependsOrder: 'sequence' },
    { label: 'Informar', type: 'process', command: '/usr/bin/printf',
      args: ['%s\\n', 'número.txt:2:1: warning: Revisar cantidad'], problemMatcher: '$gcc' },
    { label: 'Esperar', type: 'process', command: '/bin/sleep', args: ['90'] },
    { label: 'Imposible', type: 'shell', command: 'touch no', dependsOn: 'Imposible' },
    { label: 'Manual', type: 'shell', command: 'touch no', runOptions: { runOn: 'folderOpen' } },
  ];
  const file = { version: '2.0.0', tasks, presentation: { reveal: 'never' } };
  fs.writeFileSync(path.join(workspace, '.vscode/tasks.json'), '// Ensayo sin extensiones\n' + JSON.stringify(file));
}

async function run({ evaluate, wait, click }, workspace) {
  const snapshot = 'electronAPI.ext.tasks.snapshot()';
  const state = (name, status) => snapshot + '.then(s => s.runs.find(e=>e.name===' + JSON.stringify(name) +
    ')?.status===' + JSON.stringify(status) + ')';
  await click('Ejecutar');
  await wait('las tareas del proyecto', snapshot + '.then(s => !s.loading && s.tasks.length === 7)');
  const initial = await evaluate(snapshot);
  assert.equal(initial.runs.length, 0);
  assert.ok(!JSON.stringify(initial).includes('uno en español'));
  assert.equal(fs.existsSync(path.join(workspace, 'no')), false);
  await click('Ejecutar Imposible');
  await wait('la advertencia de ciclo', 'document.querySelector("aside").innerText.includes("circular")');
  assert.equal(fs.existsSync(path.join(workspace, 'no')), false);
  await click('Ejecutar Serie');
  await wait('las dependencias en secuencia', state('Serie', 'success'));
  assert.equal(fs.readFileSync(path.join(workspace, 'orden'), 'utf8'), 'uno en español · dos');
  console.log('Proyecto sin extensiones, ciclo rechazado y dependencias ordenadas OK');
  await click('Ejecutar Informar');
  await wait('el problema al finalizar', snapshot + '.then(s => s.runs[0].problems === 1)');
  await click('1 problema');
  await wait('el diagnóstico', 'document.body.innerText.includes("Revisar cantidad")');
  await click('Ejecutar Esperar');
  await wait('la tarea larga', state('Esperar', 'running'));
  await click('Detener Esperar');
  await wait('la cancelación', state('Esperar', 'cancelled'));
  await click('Actualizar tareas');
  await wait('la renovación de la clave', snapshot + '.then(s => !s.loading && s.tasks[0].key !== ' + initial.tasks[0].key + ')');
  const request = key => evaluate('electronAPI.ext.tasks.request({action:"run",key:' + key + '})');
  assert.equal(await request(initial.tasks[0].key), false);
  const key = await evaluate(snapshot + '.then(s=>s.tasks[0].key)');
  await evaluate('electronAPI.ext.revokeWorkspaceTrust()');
  assert.equal(await request(key), false);
  assert.deepEqual(await evaluate(snapshot + '.then(s=>s.tasks)'), []);
  console.log('Diagnóstico de proyecto, detención y revocación de permisos OK');
}
desktop({ fixtures: [], setup, run }).catch(error => { console.error(error); process.exitCode = 1; });
