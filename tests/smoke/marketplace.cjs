'use strict';
const assert = require('node:assert/strict');
const { desktop } = require('./desktop.cjs');

async function run({ evaluate, wait, insertText, click, reload }) {
  const rows = 'document.querySelectorAll("aside button[aria-label^=\'Abrir ficha de\']").length';
  const article = 'document.querySelector("article")?.innerText';
  const search = async text => {
    await evaluate('document.querySelector("input[aria-label=\'Buscar extensiones\']").select()');
    await insertText(text);
  };
  await wait('la barra de actividad', '!!document.querySelector("[title=Extensiones]")');
  await evaluate('document.querySelector("[title=Extensiones]").click()');
  await wait('el inventario', rows + ' === 3');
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
  await wait('las habilitadas', rows + ' === 3');
  await click('Desinstalar');
  await wait('la confirmación', '!!document.querySelector("dialog[open]")');
  await click('Cancelar');
  await click('Comandos');
  await wait('los comandos de prueba', article + '?.includes("fixture.")');
  await search('@builtin');
  await wait('los proveedores integrados', 'document.querySelector("aside").innerText.includes("Formateador integrado")');
  await click('Limpiar búsqueda');
  await click('Buscar actualizaciones');
  await wait('la comprobación manual', 'electronAPI.ext.updates.snapshot().then(s => s.checkedAt && !s.checking && s.checkedCount === 0 && !s.problems.length)');
  await evaluate(`(() => {
    const select = document.querySelector('select[aria-label="Actualizaciones de extensiones"]');
    select.value = 'notify';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await click('Pausar y descartar descargas');
  await wait('las preferencias', 'electronAPI.ext.updates.snapshot().then(s => s.mode === "notify" && s.paused)');
  await click('Open VSX');
  await wait('la conexión fallida', 'document.querySelector("aside").innerText.includes("Reintentar")');
  await click('Versiones y documentación');
  await wait('el reintento de la ficha', article + '?.includes("Reintentar")');
  assert.ok(!await evaluate('document.body.innerText.includes("ERR_NAME_NOT_RESOLVED")'));
  await click('Resumen');
  await search('@installed');
  await wait('el inventario local sin red', rows + ' === 3 && ' + article + '?.includes("VSIX local")');
  await click('Abrir ficha de Forge · Colores');
  await wait('el texto original sin traducción', article + '?.includes("Theme sample")');
  await click('Configuración');
  await wait('el texto en español', article + '?.includes("Mostrar números de línea")');
  await click('Temas e iconos');
  const theme = `document.querySelector('button[title="Noche clara · Forge · Colores"]')`;
  await wait('el tema traducido', '!!' + theme);
  await evaluate(theme + '.click()');
  await wait('la clave de tema original', 'electronAPI.ext.list().then(s => s.activeTheme === "forge-tests-localized-theme-name")');
  await reload();
  await evaluate('if (!document.querySelector("input[aria-label=\'Buscar extensiones\']")) document.querySelector("[title=Extensiones]").click()');
  assert.ok(await evaluate('electronAPI.ext.updates.snapshot().then(s => s.mode === "notify" && s.paused)'));
  await click('Temas e iconos');
  await wait('el tema al recargar', theme + '?.getAttribute("aria-pressed") === "true"');
  console.log('Traducción, texto predeterminado e identidad de tema al recargar OK');
  console.log('Filtros, habilitación, acciones locales y recuperación sin red OK');
}

desktop({ fixtures: ['status', 'workbench', 'localized'], setup() {}, run })
  .catch(error => { console.error(error); process.exitCode = 1; });
