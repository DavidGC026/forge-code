'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');
const { sample, decode } = require('../fixtures/extensions/host/notebook/serializer.js');

async function run({ evaluate, wait, click, reload }, workspace) {
  const file = path.join(workspace, 'práctica.folio');
  const another = path.join(workspace, 'otro.folio');
  const contents = () => decode(fs.readFileSync(file)).cells.map(cell => cell.value);
  const report = 'electronAPI.ext.executeCommand("fixture.book.report",[]).then(r=>r.result)';
  const state = 'electronAPI.ext.notebooks.snapshot().then(s=>s.books)';
  const node = '[...document.querySelectorAll("aside *")].reverse().find(el=>el.textContent==="práctica.folio")';
  const field = index => 'document.querySelectorAll("[data-cell] textarea")[' + (index - 1) + ']';
  const edit = async (index, text) => {
    await wait('la celda ' + index, '!!' + field(index));
    await evaluate('(() => { const el=' + field(index) + '; el.focus(); ' +
      'Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,' + JSON.stringify(text) + '); ' +
      'el.dispatchEvent(new InputEvent("input",{bubbles:true})); })()');
  };
  await wait('la carpeta', '!!' + node);
  await evaluate(node + '.click()');
  await wait('el cuaderno binario', field(2) + '?.value==="6 + 4"');
  await edit(2, '1 + 2');
  await click('Agregar celda de texto');
  await edit(3, 'Resumen');
  await click('Subir celda 3');
  await wait('la nueva posición', report + '.then(r=>r?.books[0]?.cells[1]==="Resumen")');
  await click('Eliminar celda 2');
  await click('Recuperar celda');
  await wait('recuperar el texto', field(2) + '?.value==="Resumen"');
  await click('Cerrar práctica.folio');
  await click('Cancelar');
  assert.deepEqual(contents(), ['# Resultados', '6 + 4']);
  await evaluate('electronAPI.ext.restartHost()');
  await wait('el host con los cambios pendientes', state + '.then(b=>b[0]?.online && b[0].dirty)');
  await wait('el cambio después del reinicio', report + '.then(r=>r?.books[0]?.cells[2]==="1 + 2")');
  await click('Guardar cuaderno');
  await wait('el guardado', state + '.then(b=>!b[0].dirty)');
  assert.deepEqual(contents(), ['# Resultados', 'Resumen', '1 + 2']);
  console.log('Lectura binaria, edición, reordenación y reinicio con cambios pendientes OK');

  fs.writeFileSync(file, sample('versión externa'));
  await edit(3, 'modificación');
  await click('Guardar cuaderno');
  await click('Usar versión del disco');
  await wait('el archivo externo', field(2) + '?.value==="versión externa"');
  await edit(2, '2 + 8');
  await wait('el evento de celda', report + '.then(r=>r?.books[0]?.cells[1]==="2 + 8")');
  const result = await evaluate('electronAPI.ext.executeCommand("fixture.book.save",[])');
  assert.deepEqual(result, { ok: true, result: true });
  assert.deepEqual(contents(), ['# Resultados', '2 + 8']);
  console.log('Detección de conflicto, recarga y guardado desde una extensión OK');

  const open = await evaluate('electronAPI.ext.executeCommand("fixture.book.open",[' + JSON.stringify(another) + '])');
  assert.equal(open.result, true);
  await wait('el otro cuaderno', field(2) + '?.value==="otro"');
  await evaluate('electronAPI.ext.executeCommand("fixture.book.select",[1])');
  await wait('la selección desde el host', report + '.then(r=>r?.active===1 && r.seen===1)');
  await reload();
  await wait('la sesión restaurada', 'document.querySelectorAll("[role=tab]").length===2 && !!' + field(2));
  await click('Cerrar otro.folio');
  await wait('la primera pestaña', field(2) + '?.value==="2 + 8"');
  assert.equal((await evaluate(report)).events.includes('run'), false);
  await click('Ejecutar celda 2');
  await wait('el resultado del controlador', 'document.body.innerText.includes("Resultado de 2 + 8")');
  await click('Guardar cuaderno');
  await wait('el resultado guardado', state + '.then(b=>!b[0].dirty)');
  const output = decode(fs.readFileSync(file)).cells[1];
  assert.equal(output.executionSummary.success, true);
  assert.equal(output.executionSummary.executionOrder, 1);
  assert.equal(Buffer.from(output.outputs[0].items[0].base64, 'base64').toString(), 'Resultado de 2 + 8');
  await edit(2, 'error');
  await click('Ejecutar celdas compatibles');
  await wait('el error de ejecución', 'document.body.innerText.includes("Fallo de ensayo")');
  await edit(2, 'esperar');
  await click('Ejecutar celda 2');
  await wait('la salida parcial', 'document.body.innerText.includes("En espera")');
  assert.equal(await evaluate(field(2) + '.readOnly'), true);
  await click('Detener ejecución');
  await wait('la cancelación', report + '.then(r=>r.events.includes("cancel"))');
  await wait('el desbloqueo', '!' + field(2) + '.readOnly');
  console.log('Controlador de cuaderno, salidas, errores e interrupción OK');
  await click('Cerrar práctica.folio');
  await click('No guardar');
  await wait('la liberación de los documentos', report + '.then(r=>r?.books.length===0 && r.seen===0)');
  console.log('Apertura programática, selección, recuperación y cierre de cuadernos OK');
}

desktop({ fixtures: ['notebook'], run, setup(workspace) {
  fs.writeFileSync(path.join(workspace, 'práctica.folio'), sample());
  fs.writeFileSync(path.join(workspace, 'otro.folio'), sample('otro'));
} }).catch(error => { console.error(error); process.exitCode = 1; });
