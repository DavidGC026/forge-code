'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

async function run({ evaluate, wait, click, insertText }, workspace) {
  const editor = 'window.monaco?.editor.getEditors()[0]';
  const text = editor + '?.getValue()';
  const visible = label => '[...document.querySelectorAll("button")].some(n => n.ariaLabel === ' + JSON.stringify(label) + ')';
  const command = async (id, ...args) => {
    const result = await evaluate('electronAPI.ext.executeCommand("fixture.' + id + '",' + JSON.stringify(args) + ')');
    assert.equal(result.ok, true, JSON.stringify(result.error));
    return result.result;
  };
  const input = async (label, value) => {
    const selector = 'input[aria-label="' + label + '"]';
    const field = 'document.querySelector(' + JSON.stringify(selector) + ')';
    await wait(label, '!!' + field);
    await evaluate(field + '.focus();' + field + '.select()');
    await insertText(value);
    await wait('el valor de ' + label, field + '?.value === ' + JSON.stringify(value));
  };
  const mount = async writable => {
    await click('Abrir carpeta virtual');
    await input('Dirección de la carpeta', 'memlab:/proyecto');
    assert.equal(await evaluate('document.querySelector("dialog input[type=checkbox]").checked'), false);
    if (writable) await evaluate('document.querySelector("dialog input[type=checkbox]").click()');
    await wait('abrir el montaje', '(() => {const button=document.querySelector("dialog button[type=submit]");' +
      'if(button && !button.disabled){button.click();return true;}})()');
    await wait('el listado del Worker', visible('saludo.txt'));
  };
  const type = async value => {
    await evaluate(editor + '.focus()');
    await insertText(value);
  };
  await wait('la activación por esquema', visible('Abrir carpeta virtual'));
  assert.deepEqual((await command('mount.inspect')).schemes, ['file']);
  await mount(false);
  assert.deepEqual(await command('mount.read'), { folder: 'proyecto', index: 1, denied: true,
    relative: 'proyecto/saludo.txt', text: 'hola en memoria', files: ['bloqueado.txt', 'datos/año #1.txt', 'saludo.txt'] });
  assert.equal(await command('mount.write', 'intento'), 'NoPermissions');
  await click('saludo.txt');
  await wait('el texto virtual', text + ' === "hola en memoria"');
  await type('X');
  assert.equal(await evaluate(text), 'hola en memoria');
  await click('Desconectar proyecto');
  await wait('retirada de la pestaña', '!' + visible('Cerrar saludo.txt'));
  assert.equal((await command('memory.state')).watchers, 0);
  console.log('Activación, directorio y lectura protegida entre Node y Worker OK');

  await mount(true);
  assert.deepEqual((await command('mount.inspect')).added, [[1, 0], [0, 1], [1, 0]]);
  assert.deepEqual(await command('mount.open'), { same: true, value: 'hola en memoria' });
  await wait('apertura desde Node', text + ' === "hola en memoria"');
  assert.equal(await command('mount.edit', 'Cambio · '), true);
  assert.equal((await command('memory.state')).value, 'Cambio · hola en memoria');
  await command('memory.external', 'actualizado');
  await wait('el cambio externo', text + ' === "actualizado"');
  await wait('el observador de Node',
    'electronAPI.ext.executeCommand("fixture.mount.inspect", []).then(r=>r.result?.changes.includes("/proyecto/saludo.txt"))');
  await click('Acciones de proyecto');
  await click('Nuevo archivo');
  await input('Nombre del archivo', 'copia.txt');
  await click('Crear');
  await wait('la pestaña nueva', visible('Cerrar copia.txt'));
  await click('Cerrar copia.txt');
  await click('Acciones de copia.txt');
  await click('Cambiar nombre');
  await input('Nuevo nombre', 'año #2.txt');
  await click('Renombrar');
  await click('Acciones de año #2.txt');
  await click('Eliminar…');
  await click('Eliminar');
  await wait('el borrado', '!' + visible('año #2.txt'));
  console.log('Apertura y guardado por una extensión, aviso de cambio, creación, cambio de nombre y eliminación OK');

  await click('saludo.txt');
  await wait('la versión previa', text + ' === "actualizado"');
  await type('pendiente');
  await wait('los cambios del editor', text + '?.includes("pendiente")');
  const edit = await evaluate(text);
  await command('memory.external', 'versión nueva');
  await click('Guardar archivo virtual');
  await wait('el aviso de conflicto', 'document.querySelector("dialog")?.innerText.includes("El archivo virtual cambió")');
  assert.equal(await evaluate(text), edit);
  await click('Usar versión del proveedor');
  await wait('la recarga voluntaria', text + ' === "versión nueva"');
  await type('borrador');
  await wait('el borrador', text + '?.includes("borrador")');
  const draft = await evaluate(text);
  await command('memory.dispose');
  await wait('la copia de recuperación', visible('Guardar copia local'));
  assert.equal(await evaluate(text), draft);
  assert.deepEqual((await command('mount.inspect')).schemes, ['file']);
  await click('Cerrar saludo.txt');
  await click('No guardar');
  await wait('retirada del borrador', '!' + visible('Cerrar saludo.txt'));
  assert.deepEqual(fs.readdirSync(workspace), ['origen.txt']);
  assert.equal(fs.readFileSync(path.join(workspace, 'origen.txt'), 'utf8'), 'local');
  console.log('Conflictos, desconexión con cambios y aislamiento de la carpeta local OK');
}

desktop({ fixtures: ['memory-files', 'mount-reader'],
  setup(workspace) { fs.writeFileSync(path.join(workspace, 'origen.txt'), 'local'); }, run,
}).catch(error => { console.error(error); process.exitCode = 1; });
