'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

const CTRL = 2;
const group = index => 'document.querySelector("[data-editor-group=\'' + index + '\']")';
/** What each group shows: `*` marks the one with the keyboard and the
 * brackets its active tab, as in `[uno.ts] | *dos.ts [tres.ts]`. */
const view = '[...document.querySelectorAll("[data-editor-group]")].map(g => (g.contains(document.activeElement) ? "*" : "") + ' +
  '[...g.querySelectorAll("[role=tab]")].map(t => t.getAttribute("aria-selected") === "true" ? "[" + t.textContent + "]" : t.textContent)' +
  '.join(" ")).join(" | ")';
const editor = index => 'window.monaco?.editor.getEditors().find(e => ' + group(index) + '?.contains(e.getContainerDomNode()))';

async function run(page, workspace) {
  const { evaluate, wait, click, pointerClick, key, insertText } = page;
  const shows = (label, expected) => wait(label, view + ' === ' + JSON.stringify(expected))
    .catch(async error => { throw new Error(error.message + ': «' + expected + '». Se ve «' + await evaluate(view) + '».'); });
  const invoke = (command, ...args) => evaluate('electronAPI.ext.executeCommand("fixture.webview.' + command + '",' +
    JSON.stringify(args) + ').then(r => { if (!r.ok) throw new Error(r.error.message); return r.result; })');
  const press = name => key(name, false, CTRL);
  const entry = name => '[...document.querySelectorAll("aside *")].reverse().find(node => node.textContent === "' + name + '")';
  const open = async name => { await wait(name, '!!' + entry(name)); await evaluate(entry(name) + '.click()'); };
  const menu = async (target, option) => {
    await evaluate(target + '.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 300, clientY: 200 }))');
    await click(option);
  };
  const tab = (index, name) => '[...' + group(index) + '.querySelectorAll("[role=tab]")].find(t => t.textContent === "' + name + '")';
  const ready = index => wait('el editor ' + index, '!!' + editor(index) + '?.hasTextFocus()');

  await open('uno.ts');
  await ready(1);
  await evaluate(editor(1) + '.setPosition({ lineNumber: 60, column: 1 }); ' + editor(1) + '.revealLineInCenter(60)');
  await press('\\');
  await shows('la división', '[uno.ts] | *[uno.ts]');
  await ready(2);
  assert.equal(await evaluate(editor(1) + '.getModel() === ' + editor(2) + '.getModel()'), true);
  assert.equal(await evaluate(editor(2) + '.getPosition().lineNumber'), 60, 'la segunda vista empieza donde está la primera');
  await evaluate(editor(1) + '.setPosition({ lineNumber: 3, column: 1 })');
  await insertText('// nuevo ');
  await wait('la edición compartida', editor(1) + '.getModel().getLineContent(60).startsWith("// nuevo ")');
  assert.equal(await evaluate(editor(1) + '.getPosition().lineNumber'), 3);
  await wait('el cursor en la barra de estado', 'document.body.innerText.includes("Ln 60, Col 10")');
  await press('1');
  await ready(1);
  await wait('el cursor del primero', 'document.body.innerText.includes("Ln 3, Col 1")');
  await press('z');
  await wait('el historial compartido', '!' + editor(2) + '.getModel().getLineContent(60).startsWith("// nuevo ")');
  console.log('Dos vistas del mismo archivo con cursor propio, texto e historial compartidos OK');

  await press('2');
  await ready(2);
  await open('dos.ts');
  await shows('un archivo distinto en cada lado', '[uno.ts] | *uno.ts [dos.ts]');
  await ready(2);
  await insertText('const extra = 1;');
  await press('s');
  await wait('el guardado', 'electronAPI.readFile(' + JSON.stringify(path.join(workspace, 'dos.ts')) + ').then(t => t.startsWith("const extra"))');
  await pointerClick(group(1) + '.querySelector(".view-lines")');
  await shows('el foco al pulsar', '*[uno.ts] | uno.ts [dos.ts]');
  await press('w');
  await shows('el cierre de la única vista del grupo', '*uno.ts [dos.ts]');
  await ready(1);
  assert.equal(await evaluate('monaco.editor.getModels().length'), 1, 'sólo queda el modelo que se ve');
  console.log('Archivos distintos, guardado, foco y cierre por editor OK');

  await menu(entry('tres.ts'), 'Abrir al lado');
  await shows('abrir al lado', 'uno.ts [dos.ts] | *[tres.ts]');
  await menu(tab(1, 'uno.ts'), 'Mover al otro editor');
  await shows('mover la pestaña', '[dos.ts] | *[uno.ts] tres.ts');
  // Chromium builds the drag from trusted input only, so send its events.
  await evaluate('(() => { const data = new DataTransfer(), send = (el, type) => el.dispatchEvent(new DragEvent(type, ' +
    '{ bubbles: true, cancelable: true, dataTransfer: data })); const from = ' + tab(2, 'tres.ts') + '.closest("[draggable]"), to = ' +
    tab(1, 'dos.ts') + '.closest("[draggable]"); send(from, "dragstart"); send(to, "dragover"); send(to, "drop"); send(from, "dragend"); })()');
  await shows('arrastrar entre editores', '*[tres.ts] dos.ts | [uno.ts]');
  const width = 'Math.round(' + group(1) + '.getBoundingClientRect().width)';
  const before = await evaluate(width);
  const divider = 'document.querySelector("[aria-label=\'Tamaño de los editores\']")';
  await evaluate(divider + '.focus()');
  for (let step = 0; step < 4; step++) await key('ArrowRight');
  await wait('el nuevo tamaño', width + ' > ' + (before + 40));
  await click('Poner un editor debajo del otro');
  await wait('la disposición en filas', group(2) + '.getBoundingClientRect().top >= ' + group(1) + '.getBoundingClientRect().bottom');
  await click('Poner un editor al lado del otro');
  await press('1');
  await ready(1);
  console.log('Abrir al lado, mover, arrastrar, cambiar tamaño y disposición OK');

  await invoke('report'); // Declared, so it activates the extension.
  const columns = expected => wait('los grupos en las extensiones', 'electronAPI.ext.executeCommand("fixture.webview.columns",[])' +
    '.then(r => JSON.stringify(r.result) === ' + JSON.stringify(JSON.stringify(expected)) + ')');
  await columns([[1, true, 'tres.ts', ['tres.ts', 'dos.ts']], [2, false, 'uno.ts', ['uno.ts']]]);
  assert.equal(await invoke('place', 'tres.ts', 2, true), 1, 'un documento compartido es el editor en uso');
  await shows('mostrar en la segunda columna sin quitar el foco', '*[tres.ts] dos.ts | uno.ts [tres.ts]');
  assert.equal(await invoke('closeIn', 2), true);
  await shows('cerrar sólo esa vista', '*[tres.ts] dos.ts | [uno.ts]');
  await invoke('beside');
  await shows('la vista web al lado', '*[tres.ts] dos.ts | uno.ts [Vista previa]');
  const panel = expected => wait('el estado de la vista', 'electronAPI.ext.executeCommand("fixture.webview.panel",[])' +
    '.then(r => JSON.stringify(r.result) === ' + JSON.stringify(JSON.stringify(expected)) + ')');
  await panel([2, true, false]);
  await press('2');
  await panel([2, true, true]);
  await pointerClick(tab(1, 'dos.ts'));
  await panel([2, true, false]);
  // These buttons belong to the area, not to the group which draws them.
  await pointerClick(group(2) + '.querySelector("[aria-label=\'Unir los editores\']")');
  await shows('la unión', '*uno.ts tres.ts [dos.ts] Vista previa');
  await panel([1, false, false]);
  console.log('Columnas, grupos y vista web al lado desde una extensión OK');
}

desktop({
  fixtures: ['webview'], run,
  setup(workspace) {
    const text = Array.from({ length: 120 }, (_, i) => 'export const valor' + i + ' = ' + i + ';').join('\n') + '\n';
    for (const name of ['uno.ts', 'dos.ts', 'tres.ts']) fs.writeFileSync(path.join(workspace, name), text);
  },
}).catch(error => { console.error(error); process.exitCode = 1; });
