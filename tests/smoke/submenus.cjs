'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

async function run({ evaluate, wait, key, click, pointerClick, secondWindow }, workspace) {
  const api = 'electronAPI.ext.';
  const history = api + 'executeCommand("fixture.menu.result",[]).then(r=>r.result)';
  const node = '[...document.querySelectorAll("aside *")].reverse().find(n=>n.textContent==="nota.txt")';
  const active = '(document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent.trim())';
  const title = 'Herramientas del archivo';
  const child = 'Verificar selección';
  const leaf = 'Registrar recurso';
  const file = path.join(workspace, 'nota.txt');
  const focused = text => wait('el foco en ' + text, active + '===' + JSON.stringify(text));
  const calls = count => wait('el recurso de la acción ' + count, history + '.then(a=>a.length===' + count + ')');
  await wait('la nota', '!!' + node);
  await evaluate(node + '.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,clientX:135,clientY:170}))');
  await click(title);
  await focused(child);
  await key('ArrowRight');
  await focused(leaf);
  await key('ArrowLeft');
  await focused(child);
  await key('Enter');
  await focused(leaf);
  await key('Enter');
  await calls(1);
  // Focus and scroll events close menus, and some arrive late. Monaco takes focus and scrolls its
  // input after its model exists. When another window closes, the compositor may give focus, take
  // it away and give it back. Open a menu only once the window has been quiet for a moment.
  await evaluate('window.__lastShift = 0; for (const type of ["focus", "blur", "scroll"]) ' +
    'window.addEventListener(type, () => { window.__lastShift = performance.now(); }, true); void 0');
  const settle = () => wait('el foco estable de la ventana', 'document.hasFocus() && performance.now() - window.__lastShift >= 120');
  await evaluate(node + '.click()');
  await wait('Monaco', '!!window.monaco?.editor.getEditors()[0]?.getModel() && !!document.activeElement?.closest(".monaco-editor")');
  await settle();
  await click('Acciones de extensiones');
  await focused(title);
  await key('ArrowRight');
  await focused(child);
  await key('Escape');
  await focused(title);
  await click(title);
  await click(child);
  await click(leaf);
  await calls(2);
  const native = 'document.activeElement?.shadowRoot?.querySelector(".monaco-menu")';
  const action = '[...(' + native + '?.querySelectorAll(".action-label") ?? [])].find(el=>el.innerText.includes("Herramientas del archivo"))';
  const open = async () => {
    await settle();
    await evaluate('monaco.editor.getEditors()[0].focus()');
    await key('F10', true);
    await wait('el menú de Monaco', '!!' + native);
  };
  await open();
  await wait('el submenú contextual de Monaco', '!!' + action);
  // Monaco delays its mouseup listener by 100 ms to ignore the click that opened the menu.
  await new Promise(resolve => setTimeout(resolve, 160));
  await pointerClick(action);
  await focused(child);
  await click(child);
  await click(leaf);
  await calls(3);
  assert.deepEqual(await evaluate(history), [file, file, file]);
  const other = await secondWindow();
  try {
    await other.evaluate(api + 'setEnabled("forge-tests.menus",false)');
    // The window may close before its reply arrives.
    await other.evaluate('electronAPI.close(); void 0').catch(() => undefined);
  } finally { other.close(); }
  await wait('la retirada de la acción', `!document.querySelector('button[aria-label="Acciones de extensiones"]')`);
  await open();
  assert.equal(await evaluate('!!' + action), false);
  await key('Escape');
  console.log('Submenús en Explorador, barra y menú de Monaco, foco y URI de archivo OK');
}

desktop({ fixtures: ['menus'], run, setup(workspace) {
  fs.writeFileSync(path.join(workspace, 'nota.txt'), 'contenido');
} }).catch(error => { console.error(error); process.exitCode = 1; });
