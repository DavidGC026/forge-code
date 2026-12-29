'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

async function run({ evaluate, wait, key, insertText, click }) {
  const mod = process.platform === 'darwin' ? 4 : 2;
  const results = 'document.getElementById("project-results")';
  const match = label => wait(label, results + '?.innerText.includes(' + JSON.stringify(label) + ')');
  const selected = text => wait('selección ' + text, '!' + results +
    ' && window.monaco?.editor.getEditors().some(e=>e.getModel()?.getValueInRange(e.getSelection())===' + JSON.stringify(text) + ')');
  await wait('proyecto', 'document.querySelector("aside")?.innerText.includes("origen.txt")');
  await key('p', false, mod);
  await wait('apertura rápida', 'document.activeElement.placeholder?.startsWith("Go to file")');
  await insertText('#');
  await match('iniciar');
  await insertText('inic');
  await wait('búsqueda', results + '?.getAttribute("aria-busy")==="false"');
  await match('iniciar');
  await key('Enter');
  await selected('iniciar');
  console.log('Activación por búsqueda sin editor y resolución de símbolo diferida OK');
  await key('h', true, 1);
  await match('llamante');
  await key('ArrowRight');
  await match('iniciar');
  await key('ArrowLeft');
  await match('llamante');
  await click('Salientes');
  await match('destino');
  await key('Enter');
  await selected('destino');
  console.log('Llamadas entrantes y salientes, profundidad y navegación entre archivos OK');
  await key('p', true, mod);
  await wait('paleta', 'document.activeElement.placeholder?.startsWith("Search commands")');
  await insertText('Jerarquía de tipos');
  await key('Enter');
  await match('Base');
  await click('Subtipos');
  await match('Derivada');
  await key('Escape');
  await wait('cerrar la jerarquía', '!' + results);
  console.log('Jerarquía de tipos desde la paleta y cambio de dirección OK');
}

desktop({
  fixtures: ['project-symbols'], run,
  setup(workspace) {
    fs.writeFileSync(path.join(workspace, 'origen.txt'), 'inicio\n  iniciar\n');
    fs.writeFileSync(path.join(workspace, 'destino.txt'), 'fin\n  destino\n');
  },
}).catch(error => { console.error(error); process.exitCode = 1; });
