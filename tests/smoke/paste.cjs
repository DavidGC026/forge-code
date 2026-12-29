'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

async function run({ evaluate, wait, key }) {
  const file = '[...document.querySelectorAll("aside *")].reverse().find(el=>el.textContent==="pegar.txt")';
  await wait('archivo de origen', '!!' + file);
  await evaluate(file + '.click()');
  await wait('el editor', 'window.monaco?.editor.getEditors()[0]?.getModel()?.getValue().includes("código")');
  await wait('el proveedor', 'electronAPI.ext.providers.snapshot().then(s=>s.providers.some(p=>p.kind==="paste"))');
  const mod = process.platform === 'darwin' ? 4 : 2;
  await evaluate('window.e=monaco.editor.getEditors()[0];e.focus();e.setSelection(new monaco.Selection(1,1,1,7));void 0');
  await key('c', false, mod);
  await evaluate('e.setPosition({lineNumber:2,column:1});void 0');
  await key('v', false, mod);
  await wait('pegado asistido', 'e.getValue()==="copiado · código\\nCÓDIGO"');
  assert.deepEqual((await evaluate('electronAPI.ext.executeCommand("fixture.paste.events",[])')).result,
    ['copy', 'paste', 'metadata', 'resolve']);
  assert.deepEqual(await evaluate('[e.getPosition().lineNumber,e.getPosition().column,e.getSelection().isEmpty()]'), [2, 7, true]);
  await evaluate('e.getModel().undo()');
  await wait('deshacer el pegado completo', 'e.getValue()==="código\\n"');
  await evaluate('e.setSelection(new monaco.Selection(1,1,1,4));e.focus();void 0');
  await key('c', false, mod);
  await evaluate('e.setPosition({lineNumber:2,column:1});void 0');
  await key('v', false, mod);
  await wait('pegado normal', 'e.getValue()==="código\\ncód"');
  console.log('Pegado diferido, metadatos de copia, edición adicional, deshacer y pegado normal OK');
}

// This test intentionally writes to the clipboard. Always use a private display.
if (process.env.FORGE_ISOLATED_CLIPBOARD !== '1') throw new Error('Usa una pantalla privada para esta prueba.');
desktop({
  fixtures: ['paste'], run,
  setup(workspace) { fs.writeFileSync(path.join(workspace, 'pegar.txt'), 'código\n'); },
}).catch(error => { console.error(error); process.exitCode = 1; });
