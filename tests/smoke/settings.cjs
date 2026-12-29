'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

const file = workspace => path.join(workspace, '.forge', 'settings.json');
const read = 'electronAPI.ext.executeCommand("fixture.settings.state",[]).then(r=>r.result)';
const write = value => 'electronAPI.ext.executeCommand("fixture.settings.write",[' + value + '])';

async function run({ evaluate, wait, click, reload }, workspace) {
  const node = '[...document.querySelectorAll("aside *")].reverse().find(n=>n.textContent==="main.js")';
  await wait('la carpeta', '!!' + node);
  await evaluate(node + '.click()');
  await wait('el lenguaje del documento', read + '.then(s=>s?.doc===4)');
  const initial = await evaluate(read);
  assert.equal(initial.general, 2);
  assert.equal(initial.uri, 4);
  assert.equal(initial.ts, 4);
  assert.deepEqual(initial.inspect.languageIds, ['javascript', 'typescript']);
  assert.equal(initial.inspect.defaultLanguageValue, 4);
  assert.equal((await evaluate(write(6))).ok, true);
  await wait('el aviso por lenguaje', read + '.then(s=>s.uri===6 && s.changed.length)');
  const localized = await evaluate(read);
  assert.deepEqual(localized.changed.at(-1), [true, false]);
  assert.equal(localized.doc, 6);
  assert.equal(localized.inspect.workspaceLanguageValue, 6);
  assert.equal(localized.ts, 4);
  const disk = () => JSON.parse(fs.readFileSync(file(workspace), 'utf8'));
  assert.deepEqual(disk()['[javascript]'], { 'sample.width': 6, other: true });
  assert.equal((await evaluate(write(null))).ok, true);
  await wait('la herencia al borrar', read + '.then(s=>s.js===4)');
  assert.deepEqual(disk()['[javascript]'], { other: true });
  console.log('Configuración por URI y documento, inspección y cambio de un solo lenguaje OK');

  await evaluate('document.querySelector("[title=Extensiones]").click()');
  await click('Instaladas');
  await click('Abrir ficha de Forge · Ajustes por lenguaje');
  await click('Configuración');
  const select = async (selector, value) => {
    const el = 'document.querySelector(' + JSON.stringify(selector) + ')';
    await wait('el selector ' + selector, '!!' + el);
    await evaluate('(()=>{const input=' + el + ';input.value=' + JSON.stringify(value) +
      '; input.dispatchEvent(new Event("change",{bubbles:true}))})()');
  };
  await select('#extension-setting-language', 'javascript');
  await select('select[aria-label="Guardar ajustes de lenguaje en"]', 'workspace');
  assert.ok(!await evaluate('document.querySelector("article").innerText.includes("sample.general")'));
  await select('select[aria-label="sample.width"]', '8');
  await wait('el valor elegido desde el panel', read + '.then(s=>s.js===8 && s.ts===4)');
  assert.equal(disk()['[javascript]']['sample.width'], 8);
  await reload();
  await wait('la preferencia de la carpeta tras recargar', read + '.then(s=>s?.js===8 && s.ts===4 && s.general===2)');
  console.log('Elección de lenguaje y carpeta en ajustes y persistencia tras recarga OK');
}

desktop({ fixtures: ['settings'], run, setup(workspace) {
  fs.writeFileSync(path.join(workspace, 'main.js'), 'const n = 1;');
  fs.mkdirSync(path.join(workspace, '.forge'), { recursive: true });
  fs.writeFileSync(file(workspace), JSON.stringify({ '[javascript]': { other: true } }));
} }).catch(error => { console.error(error); process.exitCode = 1; });
