'use strict';
const assert = require('node:assert/strict');
const { desktop } = require('./desktop.cjs');

async function run(page) {
  const { evaluate, wait, click, key, insertText } = page;
  const command = id => evaluate('electronAPI.ext.executeCommand("quick.' + id + '",[])');
  const open = 'document.querySelector("#extension-question")';
  const input = 'document.querySelector("#extension-input")';
  const pick = 'document.querySelector("#extension-question [role=combobox]")';
  const other = await page.secondWindow();
  try {
    assert.equal((await command('open')).result, 'abierto');
    await wait('la entrada', input + '?.value==="Nombre"');
    assert.equal(await other.evaluate('!!' + open), false);
    assert.equal(await other.evaluate('electronAPI.ext.ui.snapshot().then(s=>s.prompts.length)'), 0);
    await evaluate(input + '.focus();' + input + '.select()');
    await insertText('a');
    await wait('la validación', input + '?.getAttribute("aria-invalid")==="true"');
    await insertText('bc');
    await wait('el valor válido', input + '?.getAttribute("aria-invalid")==="false"');
    await click('Aceptar');
    await wait('la lista', pick + '?.placeholder==="Destino de abc"');
    await click('Atrás');
    await wait('la entrada de vuelta', input + '?.value==="abc"');
    await click('Aceptar');
    await click('Fijar destino');
    await wait('la selección programática', open + '?.querySelector("[data-current]")?.textContent.includes("Remoto")');
    await evaluate(pick + '.focus()');
    await insertText('ssh');
    await wait('la actualización', 'document.querySelector("#extension-title")?.textContent.includes("Filtro ssh")');
    await evaluate(open + '.querySelector("[role=option]").click()');
    await wait('el cierre', '!' + open);
    assert.deepEqual((await command('report')).result, ['pin', 'abc', 55]);
    await command('open');
    await wait('otra entrada', '!!' + input);
    await evaluate(input + '.focus()');
    await key('Escape');
    await wait('la cancelación', '!' + open);
    await command('open');
    await wait('la última entrada', '!!' + input);
    await evaluate('electronAPI.ext.restartHost()');
    await wait('la limpieza del cuadro', '!' + open);
    assert.equal(await other.evaluate('!!' + open), false);
    console.log('Entrada persistente, botones, identidad, dos ventanas, Escape y reinicio OK');
  } finally {
    await other.evaluate('electronAPI.close();void 0').catch(() => undefined);
    other.close();
  }
}
desktop({ fixtures: ['quick'], setup() {}, run }).catch(error => { console.error(error); process.exitCode = 1; });
