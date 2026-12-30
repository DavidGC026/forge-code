'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { desktop } = require('./desktop.cjs');

const name = 'Prueba á #1.ts';
const source = 'const nombre: string = 42;\nfunction iniciarEditor() {\n  return saludarEnFor\n}\n';
const globals = 'globales.ts';
const globalSource = 'export async function resumir(valores: number[]) {\n' +
  '  const dobles = new Map<string, number>();\n' +
  '  for (const valor of valores) dobles.set(String(valor), valor * 2);\n' +
  '  const cantidad = await Promise.resolve(Number("1") + dobles.size);\n' +
  '  const total: number = Math.max(cantidad, 0);\n  return total;\n}\n';

/** The bundled declarations have to reach the packaged editor. A wrong type
 * for Math.max is only reported when they do, so that error also proves the
 * file was fully analyzed before checking that nothing else is listed. */
async function builtins({ evaluate, wait }) {
  await evaluate('[...document.querySelectorAll("aside *")].reverse().find(n => n.textContent === ' + JSON.stringify(globals) + ').click()');
  const model = 'monaco.editor.getModels().find(m => m.uri.path.endsWith("/' + globals + '"))';
  await wait('el archivo con objetos globales', '!!' + model);
  await evaluate('window.g = ' + model + '; g.pushEditOperations([], [{ range: g.findMatches("total: number", false, false, true, null, false)[0].range,' +
    ' text: "total: string" }], () => null); void 0');
  const errors = 'monaco.editor.getModelMarkers({owner:"lsp",resource:g.uri}).filter(m => m.severity === monaco.MarkerSeverity.Error)';
  const listed = file => '[...document.querySelectorAll("button")].filter(n => n.innerText.includes(' + JSON.stringify(file + ':') + ')).length';
  try {
    await wait('el análisis de los objetos globales', errors + '.length > 0', 20000);
    const found = await evaluate(errors + '.map(m => ({ code: m.code, message: m.message }))');
    assert.deepEqual(found.map(error => error.code), ['2322'], found.map(error => error.message).join('\n'));
    await evaluate('document.querySelector(\'[aria-label^="Ver problemas:"]\').click()');
    await wait('el error de tipo en Problemas', listed(globals) + ' === 1 && ' + listed(name) + ' > 0');
  } finally {
    // An unsaved tab would hold the window open after a failure.
    await evaluate('g.undo(); void 0');
  }
  await wait('la lista de Problemas sin errores en los objetos globales', listed(globals) + ' === 0 && ' + listed(name) + ' > 0');
  assert.equal(await evaluate('g.getValue()'), globalSource);
  assert.deepEqual(await evaluate(errors + '.map(m => m.message)'), []);
  console.log('Map, Promise, Number y Math reconocidos sin errores en Problemas OK');
}

async function run(page, workspace) {
  const { evaluate, wait, key, secondWindow, insertText } = page;
  const entry = '[...document.querySelectorAll("aside *")].reverse().find(n => n.textContent === ' + JSON.stringify(name) + ')';
  await wait('la entrada del archivo', '!!' + entry);
  await evaluate(entry + '.click()');
  await wait('el modelo TypeScript', 'window.monaco?.editor.getEditors()[0]?.getModel()?.getLanguageId() === "typescript"');
  await evaluate('window.e = monaco.editor.getEditors()[0]; void 0');
  const markers = 'monaco.editor.getModelMarkers({owner:"lsp",resource:e.getModel().uri})';
  await wait('los dos errores de TypeScript', '["2322","2304"].every(code => ' + markers + '.some(m => m.code === code))', 20000);
  await wait('el símbolo de la función', 'document.querySelector("aside").innerText.includes("iniciarEditor")');
  console.log('Errores y símbolos en rutas con espacios, acentos y # OK');

  await evaluate('e.focus();e.setPosition({lineNumber:3,column:22});e.trigger("keyboard","editor.action.triggerSuggest",{});void 0');
  await wait('la importación de utilidades', '[...document.querySelectorAll(".suggest-widget")].some(n => n.innerText.includes("saludarEnForge") && n.innerText.includes("utilidades"))');
  await evaluate('e.trigger("keyboard","acceptSelectedSuggestion",{});void 0');
  await wait('la importación y la referencia', 'e.getValue().includes("import { saludarEnForge }") && e.getValue().includes("return saludarEnForge")');
  await wait('la retirada del error de referencia', '!' + markers + '.some(m => m.code === "2304") && ' + markers + '.some(m => m.code === "2322")');
  await evaluate('e.setPosition({lineNumber:5,column:15});e.trigger("keyboard","editor.action.showHover",{});void 0');
  await wait('la documentación del símbolo importado', '[...document.querySelectorAll(".monaco-hover")].some(n => n.innerText.includes("Convierte a un saludo."))');
  await key('Escape');
  await evaluate('e.trigger("keyboard","undo",{});void 0');
  assert.equal(await evaluate('e.getValue()'), source);
  await wait('el regreso del diagnóstico tras deshacer', markers + '.some(m => m.code === "2304")');
  assert.equal(fs.readFileSync(path.join(workspace, name), 'utf8'), source);
  console.log('Sugerencia, importación automática, ayuda, deshacer y diagnóstico actualizado OK');

  const second = await secondWindow();
  const path2 = JSON.stringify(path.resolve(workspace, '../ventana2'));
  const uri2 = JSON.stringify(require('node:url').pathToFileURL(path.resolve(workspace, '../ventana2/dos.ts')).href);
  try {
    assert.equal(await second.evaluate('electronAPI.lsp.start(' + path2 + ')'), false);
    await second.evaluate('electronAPI.watchWorkspace(' + path2 + ')');
    assert.equal(await second.evaluate('electronAPI.lsp.start(' + path2 + ')'), true);
    await second.evaluate('window.diagnostics=[];electronAPI.lsp.onDiagnostics(d=>diagnostics.push(d));' +
      'electronAPI.lsp.notification("textDocument/didOpen",{textDocument:{uri:' + uri2 +
      ',languageId:"typescript",version:1,text:"const dos: number = false;"}});void 0');
    await second.wait('el error de la segunda ventana',
      'diagnostics.some(d=>d.uri===' + uri2 + ' && d.diagnostics.some(m=>m.code===2322))');
    const track = 'window.fileEvents=[];electronAPI.onFsChanged(event=>fileEvents.push(event.path));void 0';
    await Promise.all([evaluate(track),second.evaluate(track)]);
    fs.writeFileSync(path.join(workspace, 'primera.txt'), '1');
    fs.writeFileSync(path.resolve(workspace, '../ventana2/segunda.txt'), '2');
    await wait('el aviso de disco de la primera ventana', 'fileEvents.some(p=>p.endsWith("/primera.txt"))');
    await second.wait('el aviso de disco de la segunda ventana', 'fileEvents.some(p=>p.endsWith("/segunda.txt"))');
    assert.equal(await evaluate('fileEvents.some(p=>p.endsWith("/segunda.txt"))'),false);
    assert.equal(await second.evaluate('fileEvents.some(p=>p.endsWith("/primera.txt"))'),false);
    await evaluate('e.getModel().redo()');
    assert.ok((await evaluate('e.getValue()')).includes('import { saludarEnForge }'));
    await wait('la primera ventana en segundo plano', '!' + markers + '.some(m=>m.code==="2304") && ' + markers + '.some(m=>m.code==="2322")');
    assert.equal(await second.evaluate('diagnostics.every(d => d.uri === ' + uri2 + ')'), true);
  } finally {
    await second.evaluate('electronAPI.close();void 0').catch(() => undefined);
    second.close();
  }
  await evaluate('e.getModel().undo()');
  await wait('el servidor original después de cerrar la segunda ventana', markers + '.some(m=>m.code==="2304")');
  assert.equal(await evaluate('e.getValue()'), source);
  fs.writeFileSync(path.join(workspace, 'tercera.txt'), '3');
  await wait('el árbol tras cerrar la otra ventana', 'document.querySelector("aside").innerText.includes("tercera.txt")');
  console.log('Dos procesos de lenguaje, cambios de disco en segundo plano y cierre independiente OK');
  await evaluate('e.focus();void 0');
  await key('t', false, process.platform === 'darwin' ? 4 : 2);
  await wait('buscador de símbolos', 'document.activeElement.getAttribute("aria-controls")==="project-results"');
  await insertText('saludarEn');
  await wait('símbolo del proyecto', 'document.getElementById("project-results")?.innerText.includes("saludarEnForge")');
  await key('Enter');
  await wait('saltar al símbolo del segundo archivo', '!document.getElementById("project-results") && monaco.editor.getEditors().some(editor => editor.getModel()?.uri.path.endsWith("/utilidades.ts") && editor.getPosition()?.lineNumber === 2 && editor.getModel().getValueInRange(editor.getSelection()) === "saludarEnForge")');
  console.log('Ctrl+T busca y abre un símbolo en otro archivo TypeScript OK');
  await builtins(page);
}

desktop({
  fixtures: [], run,
  setup(workspace) {
    fs.mkdirSync(path.resolve(workspace, '../ventana2'));
    fs.writeFileSync(path.join(workspace, name), source);
    fs.writeFileSync(path.join(workspace, globals), globalSource);
    fs.writeFileSync(path.join(workspace, 'tsconfig.json'), JSON.stringify({
      compilerOptions: { strict: true, target: 'ES2020', module: 'commonjs' }, include: ['*.ts'],
    }));
    fs.writeFileSync(path.join(workspace, 'utilidades.ts'),
      '/** Convierte a un saludo. */\nexport function saludarEnForge(nombre: string) {\n  return "Hola " + nombre;\n}\n');
  },
}).catch(error => { console.error(error); process.exitCode = 1; });
