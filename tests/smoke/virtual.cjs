'use strict';
const assert = require('node:assert/strict');
const { desktop } = require('./desktop.cjs');
const fs = require('node:fs');
const path = require('node:path');

async function run({ evaluate, wait, click, insertText }, workspace) {
  const command = async name => {
    const answer = await evaluate('electronAPI.ext.executeCommand("fixture.virtual.' + name + '", [])');
    assert.equal(answer.ok, true, JSON.stringify(answer.error));
    return answer.result;
  };
  const text = 'window.monaco?.editor.getEditors()[0]?.getValue()';
  const has = name => '[...document.querySelectorAll("button")].some(n => n.ariaLabel === "Cerrar ' + name + '")';
  assert.deepEqual(await command('show'), { same: true, edited: false, wrote: false, scheme: 'report' });
  const expected = '# Informe 1\n/Análisis 100%.md\nvista=1\ncambios';
  await wait('el informe', text + ' === ' + JSON.stringify(expected));
  assert.ok(await evaluate('document.body.innerText.includes("Solo lectura")'));
  await evaluate('window.monaco.editor.getEditors()[0].focus()');
  await insertText('X');
  assert.equal(await evaluate(text), expected);
  assert.deepEqual(fs.readdirSync(workspace), ['origen.txt']);
  console.log('Informe virtual en un Worker, identidad y solo lectura OK');
  assert.deepEqual(await command('read'), { text: expected, language: 'markdown' });
  await command('next');
  await wait('el cambio del proveedor', text + '?.startsWith("# Informe 2")');
  assert.deepEqual(await command('state'), { closed: false, dirty: false, text: expected.replace('Informe 1', 'Informe 2'), editor: true });
  await evaluate('[...document.querySelectorAll("aside *")].reverse().find(n => n.textContent === "origen.txt").click()');
  await wait('la pestaña local', text + ' === "Texto local"');
  assert.ok(await evaluate(has('Análisis 100%.md')));
  await click('Estado del lenguaje · plaintext');
  await wait('el detalle del lenguaje', 'document.querySelector("footer [role=dialog]")?.innerText.includes("Indicador para archivos de texto")');
  assert.equal(await evaluate('document.querySelectorAll(`footer [data-extension="forge-tests.status"]`).length'), 1);
  await click('Cerrar estado del lenguaje');
  await click('Revisar');
  await wait('la acción de estado', 'document.querySelector("footer").innerText.includes("Revisado 1")');
  console.log('Indicador de lenguaje y acción general independientes OK');
  await command('next');
  await wait('el cambio en segundo plano', 'electronAPI.ext.executeCommand("fixture.virtual.state", []).then(r => r.result.text.startsWith("# Informe 3"))');
  assert.equal(await evaluate(text), 'Texto local');
  assert.equal((await command('state')).editor, false);
  assert.deepEqual(await command('read'), { text: expected.replace('Informe 1', 'Informe 3'), language: 'markdown' });
  await command('dispose');
  await wait('la retirada del informe', '!' + has('Análisis 100%.md'));
  assert.equal((await command('state')).closed, true);
  assert.equal(await evaluate(text), 'Texto local');
  assert.equal(fs.readFileSync(path.join(workspace, 'origen.txt'), 'utf8'), 'Texto local');
  assert.equal((await evaluate('electronAPI.ext.executeCommand("fixture.virtual.read", [])')).ok, false);
  await evaluate('electronAPI.ext.restartHost()');
  await command('show');
  await wait('el informe tras reiniciar', text + ' === ' + JSON.stringify(expected));
  await evaluate('electronAPI.ext.revokeWorkspaceTrust()');
  await wait('la revocación del informe', '!' + has('Análisis 100%.md'));
  await wait('la vuelta al documento local', text + ' === "Texto local"');
  console.log('Lectura entre Node y Worker, reinicio y revocación OK');
  console.log('Actualizaciones sin mover el foco y cierre al retirar el proveedor OK');
}
desktop({
  fixtures: ['virtual', 'virtual-reader', 'status'], run,
  setup(workspace) { fs.writeFileSync(path.join(workspace, 'origen.txt'), 'Texto local'); },
}).catch(error => { console.error(error); process.exitCode = 1; });
