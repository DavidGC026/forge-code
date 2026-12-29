'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

const ext = 'electronAPI.ext.';
const report = ext + 'executeCommand("fixture.windows.report",[])';
const state = ext + 'hostState()';
const sibling = workspace => path.resolve(workspace, '../segundo');
const watch = (view, folder) => view.evaluate('electronAPI.watchWorkspace(' + JSON.stringify(folder) + ')');
const doc = (view, folder, text) => view.evaluate(ext + 'syncDocument(' + JSON.stringify({
  kind: 'open', document: {
    uri: path.join(folder, 'mismo.txt'), languageId: 'plaintext', version: 1, content: text, isDirty: true,
  },
}) + ')');

async function check(view, root, trusted, texts, count) {
  const response = await view.evaluate(report);
  assert.ok(response.ok, JSON.stringify(response.error));
  assert.deepEqual(response.result, { root, trusted, texts, count });
}

async function run(first, workspace) {
  await first.wait('el host inicial', state + '.then(s=>s.status === "running")');
  await doc(first, workspace, 'pendiente uno');
  await check(first, workspace, true, ['pendiente uno'], 1);
  const second = await first.secondWindow();
  const other = sibling(workspace);
  try {
    await watch(second, other);
    await check(second, other, false, [], 1);
    await doc(second, other, 'pendiente dos');
    await check(second, other, false, ['pendiente dos'], 2);
    await check(first, workspace, true, ['pendiente uno'], 2);

    await first.evaluate('window.reply=' + ext + 'executeCommand("fixture.windows.message",["Mensaje exclusivo"]);void 0');
    await first.wait('la pregunta en su ventana', 'document.body.innerText.includes("Mensaje exclusivo")');
    assert.equal(await second.evaluate('document.body.innerText.includes("Mensaje exclusivo")'), false);
    await first.click('Listo');
    assert.equal((await first.evaluate('reply')).result, 'Listo');

    await second.evaluate(ext + 'grantWorkspaceTrust()');
    await check(second, other, true, ['pendiente dos'], 1);
    await second.evaluate(ext + 'restartHost()');
    await check(first, workspace, true, ['pendiente uno'], 3);
    await second.evaluate(ext + 'revokeWorkspaceTrust()');
    await check(second, other, false, ['pendiente dos'], 1);
    await check(first, workspace, true, ['pendiente uno'], 4);
    console.log('Documentos sin guardar, notificaciones, confianza y reinicios independientes OK');

    await watch(second, path.join(workspace, 'hija'));
    await check(second, path.join(workspace, 'hija'), true, [], 1);
    await first.evaluate(ext + 'revokeWorkspaceTrust()');
    await check(second, path.join(workspace, 'hija'), false, [], 1);
    await first.evaluate(ext + 'grantWorkspaceTrust()');
    await check(second, path.join(workspace, 'hija'), true, [], 1);
    await second.evaluate(ext + 'setEnabled("forge-tests.windows",false)');
    assert.equal((await first.evaluate(state)).status, 'stopped');
    await first.evaluate(ext + 'setEnabled("forge-tests.windows",true)');
    await check(second, path.join(workspace, 'hija'), true, [], 1);
    await first.evaluate(ext + 'setSafeMode(true)');
    assert.equal((await second.evaluate(state)).status, 'stopped');
    await second.evaluate(ext + 'setSafeMode(false)');
    await check(first, workspace, true, ['pendiente uno'], 1);
  } finally {
    await second.evaluate('electronAPI.close();void 0').catch(() => {});
    second.close();
  }
  await check(first, workspace, true, ['pendiente uno'], 2);
  console.log('Confianza heredada, paquetes, modo seguro y cierre independiente OK');
}

desktop({ fixtures: ['windows'], run, setup(workspace) {
  fs.mkdirSync(sibling(workspace));
  fs.mkdirSync(path.join(workspace, 'hija'));
} }).catch(error => { console.error(error); process.exitCode = 1; });
