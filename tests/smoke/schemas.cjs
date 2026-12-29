'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

async function run({ evaluate, wait, click }) {
  const model = 'window.monaco?.editor.getEditors()[0]?.getModel()';
  const owner = 'monaco.editor.getModelMarkers({ resource: ' + model + '.uri, owner: "json" })';
  const schemas = 'monaco.json.jsonDefaults.diagnosticsOptions.schemas';
  async function open(name) {
    const entry = '[...document.querySelectorAll("aside *")].reverse().find(n => n.textContent === ' + JSON.stringify(name) + ')';
    await wait('la entrada ' + name, '!!' + entry);
    await evaluate(entry + '.click()');
    await wait('el documento ' + name, model + '?.uri.path.endsWith(' + JSON.stringify('/' + name) + ')');
    await wait('el lenguaje JSON', model + '?.getLanguageId() === "json"');
  }
  await open('sample.json');
  await wait('la referencia local al tipo de modo', owner + '.some(m => m.message.includes("rápido") && m.startColumn === 9)');
  assert.equal(await evaluate('monaco.json.jsonDefaults.diagnosticsOptions.enableSchemaRequest'), false);
  await open('ignore-sample.json');
  // Force the same validation used by markers instead of checking absence
  // before the asynchronous worker has seen this file.
  const check = '(async () => { const uri = ' + model + '.uri; const get = await monaco.json.getWorker();' +
    'const service = await get(uri); return service.doValidation(uri.toString()) })()';
  assert.deepEqual(await evaluate(check), []);
  console.log('Esquema JSON con exclusión, referencia JSONC y fragmento OK');
  await open('package.json');
  await wait('los dos avisos del manifiesto', owner + '.length === 2');
  assert.deepEqual(await evaluate(owner + '.map(m => m.startColumn).sort()'), [27, 64]);
  await open('.prettierrc');
  await wait('el aviso de ancho', owner + '.length === 1 && ' + owner + '[0].startColumn === 15');
  console.log('Validación sin red de Prettier y ESLint en package.json y .prettierrc OK');
  await evaluate('document.querySelector("[title=Extensiones]").click()');
  await click('Deshabilitar Forge · Esquemas JSON');
  await wait('la retirada del esquema', schemas + '.length === 0 && ' + model + '?.getLanguageId() === "plaintext" && !' + owner + '.length');
  await click('Habilitar Forge · Esquemas JSON');
  await wait('el regreso de la validación', model + '?.getLanguageId() === "json" && ' + owner + '.length === 1');
  console.log('Retirada y recuperación de esquemas con la pestaña abierta OK');
}

desktop({
  fixtures: ['schemas'], run,
  setup(workspace) {
    for (const name of ['sample.json', 'ignore-sample.json']) fs.writeFileSync(path.join(workspace, name), '{"mode":42}');
    fs.writeFileSync(path.join(workspace, '.prettierrc'), '{"printWidth":"ochenta"}');
    fs.writeFileSync(path.join(workspace, 'package.json'), '{"prettier":{"printWidth":"ochenta"},"eslintConfig":{"extends":42}}');
  },
}).catch(error => { console.error(error); process.exitCode = 1; });
