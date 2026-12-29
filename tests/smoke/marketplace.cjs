'use strict';
const assert = require('node:assert/strict');
const { desktop } = require('./desktop.cjs');

async function run({ evaluate, wait, insertText, click }) {
  const rows = 'document.querySelectorAll("aside button[aria-label^=\'Abrir ficha de\']").length';
  const article = 'document.querySelector("article")?.innerText';
  const search = async text => {
    await evaluate('document.querySelector("input[aria-label=\'Buscar extensiones\']").select()');
    await insertText(text);
  };
  await wait('la barra de actividad', '!!document.querySelector("[title=Extensiones]")');
  await evaluate('document.querySelector("[title=Extensiones]").click()');
  await wait('el inventario', rows + ' === 2');
  await click('Abrir ficha de Forge · Controles');
  await wait('el paquete', article + '?.includes("VSIX local")');
  assert.ok(await evaluate(article + '.includes("forge-tests.workbench")'));
  await click('Deshabilitar');
  await wait('el cambio de estado', article + '?.includes("Deshabilitada")');
  await search('@disabled control');
  await wait('la selección local', rows + ' === 1');
  await click('Habilitar');
  await wait('la salida del filtro', rows + ' === 0');
  await search('@enabled');
  await wait('las habilitadas', rows + ' === 2');
  await click('Desinstalar');
  await wait('la confirmación', '!!document.querySelector("dialog[open]")');
  await click('Cancelar');
  await click('Comandos');
  await wait('los comandos de prueba', article + '?.includes("fixture.")');
  await search('@builtin');
  await wait('los proveedores integrados', 'document.querySelector("aside").innerText.includes("Formateador integrado")');
  await click('Limpiar búsqueda');
  await click('Open VSX');
  await wait('la conexión fallida', 'document.querySelector("aside").innerText.includes("Reintentar")');
  await click('Versiones y documentación');
  await wait('el reintento de la ficha', article + '?.includes("Reintentar")');
  assert.ok(!await evaluate('document.body.innerText.includes("ERR_NAME_NOT_RESOLVED")'));
  await click('Resumen');
  await search('@installed');
  await wait('el inventario local sin red', rows + ' === 2 && ' + article + '?.includes("VSIX local")');
  console.log('Filtros, habilitación, acciones locales y recuperación sin red OK');
}

desktop({ fixtures: ['status', 'workbench'], setup() {}, run })
  .catch(error => { console.error(error); process.exitCode = 1; });
