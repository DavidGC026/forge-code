'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

async function run({ evaluate, wait, click }) {
  const stats = 'electronAPI.ext.executeCommand("fixture.tests.stats",[]).then(r=>r.result)';
  const select = 'document.querySelector("select[aria-label=\'Perfil de Taller\']")';
  const report = 'document.querySelector("section[aria-label=Cobertura]")';
  await click('Ejecutar');
  await wait('el perfil de cobertura', select + '?.innerText.includes("Medir cobertura")');
  await evaluate('(() => {const e=' + select + '; e.value=[...e.options].find(o=>o.textContent==="Medir cobertura").value;' +
    'e.dispatchEvent(new Event("change",{bubbles:true})) })()');
  await click('Ejecutar pruebas de Taller');
  await wait('el resumen', report + '?.innerText.includes("Instrucciones 2/3")');
  const overview = await evaluate(report + '.innerText');
  for (const label of ['67 %', 'Ramas 1/2', 'Declaraciones 1/1']) assert.ok(overview.includes(label), overview);
  assert.equal((await evaluate(stats)).loaded, undefined);
  await click('Ver cobertura de tareas.txt');
  const editor = 'window.monaco?.editor.getEditors()[0]';
  const marks = 'document.querySelectorAll(".monaco-editor .forge-coverage-hit,.monaco-editor .forge-coverage-miss,.monaco-editor .forge-coverage-partial").length';
  await wait('las marcas de cobertura', marks + ' === 3');
  await wait('la primera rama omitida', editor + '?.getPosition().lineNumber === 2');
  assert.equal((await evaluate(stats)).loaded, 1);
  await evaluate(editor + '.executeEdits("qa",[{range:new monaco.Range(1,1,1,1),text:"a"}])');
  await wait('la retirada de marcas al editar', marks + ' === 0');
  await evaluate(editor + '.trigger("qa","undo",null)');
  await click('Ver cobertura de tareas.txt');
  await wait('la segunda carga', marks + ' === 3');
  await click('Quitar marcas de cobertura');
  await wait('la retirada manual de las marcas', marks + ' === 0');
  console.log('Resumen de instrucciones, ramas y declaraciones, detalle bajo demanda y marcas de línea OK');
  await click('Ver cobertura de tareas.txt');
  await wait('la tercera carga', marks + ' === 3');
  await click('Limpiar resultados');
  await wait('la retirada del informe', '!' + report + ' && ' + marks + ' === 0');
  await wait('la liberación del resultado', stats + '.then(s=>s.disposed===1)');
  assert.equal((await evaluate(stats)).loaded, 3);
  console.log('Retirada al editar o limpiar y liberación de resultados OK');
}

desktop({
  fixtures: ['testing'], run, setup(workspace) { fs.writeFileSync(path.join(workspace, 'tareas.txt'), 'uno!\ndos!\ntres\n'); },
}).catch(error => { console.error(error); process.exitCode = 1; });
