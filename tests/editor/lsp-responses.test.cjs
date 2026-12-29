'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const { NativeCompletions } = require('../../src/lsp/completions.ts');
const { convertHover, readSymbols } = require('../../src/lsp/responses.ts');
const { lspClient } = require('../../src/lsp/client.ts');
const uri = 'file:///test.ts';
const range = (a, b, line = 0) => ({ start: {line, character:a}, end: {line, character:b} });
const pos = {lineNumber: 2, column: 6};
const languages = { CompletionItemKind: {Text: 18, Method: 0}, CompletionItemTag: {Deprecated: 1},
  CompletionItemInsertTextRule: {InsertAsSnippet:4} };
const model = {
  uri: {scheme:'file', toString: () => uri}, getVersionId: () => 1, isDisposed: () => false,
  getWordUntilPosition: () => ({startColumn: 2}), getLineCount: () => 2, getLineMaxColumn: () => 12,
};
const item = { label: 'saludar', kind: 2, data: {file: 'module'},
  textEdit: {newText:'saludar()', insert:range(1,5,1), replace:range(1,10,1)} };
const addImport = {range:range(0,0), newText:'import {saludar} from "./otro"\n'};

test('native completions validate insert/replace ranges, edits, tags and snippets', () => {
  const choices = new NativeCompletions();
  const read = items => choices.read({languages}, model, pos, items, () => true);
  assert.equal(read({items: {}}), undefined);
  const response = read({ isIncomplete:true, items:[
    null, false, {}, {label:{}}, {...item,textEdit:{range:range(0,1),newText:'elsewhere'}},
    {...item,textEdit:{range:range(0,18,1),newText:'off model'}},
    {...item, tags:[1], insertTextFormat:2, additionalTextEdits:[addImport]},
    {label:'otra', additionalTextEdits:[addImport, addImport]},
    {label:'sin efectos', additionalTextEdits:[addImport, {range:range(2,4,1),newText:''}]},
  ]});
  assert.equal(response.incomplete, true);
  assert.equal(response.suggestions.length, 3);
  const [valid, duplicate, overlap] = response.suggestions;
  assert.equal(valid.kind, 0);
  assert.equal(valid.range.insert.endColumn, 6);
  assert.equal(valid.range.replace.endColumn, 11);
  assert.deepEqual(valid.tags, [1]);
  assert.equal(valid.insertTextRules, 4);
  assert.equal(valid.additionalTextEdits[0].text, addImport.newText);
  assert.equal(duplicate.additionalTextEdits, undefined);
  assert.equal(overlap.additionalTextEdits, undefined);
});

test('resolution enriches a choice without changing it and drops stale imports', async t => {
  const choices = new NativeCompletions();
  let current = true;
  const token = {isCancellationRequested:false};
  const read = () => choices.read({languages}, model, pos, [item], () => current).suggestions[0];
  global.window = {electronAPI:{lsp:{ request:async (name, data) => {
    assert.equal(name, 'completionItem/resolve');
    assert.deepEqual(data, item);
    return {label:'other', insertText:'ignored', detail:'detalle', additionalTextEdits:[addImport],
      documentation:{kind:'markdown',value:'ayuda',isTrusted:true}};
  }}}};
  t.after(() => { delete global.window; });
  const result = await choices.resolve(read(),token);
  assert.equal(result.label, item.label);
  assert.equal(result.insertText, item.textEdit.newText);
  assert.equal(result.detail, 'detalle');
  assert.equal(result.documentation.isTrusted, false);
  assert.equal(result.additionalTextEdits.length,1);
  const stale = read();
  const resolving = choices.resolve(stale,token);
  current = false;
  assert.equal(await resolving, stale);
});

test('hover supports plaintext, markdown and fenced code with no trusted commands', () => {
  const hover = convertHover({ contents:[
    {kind:'plaintext',value:'[a](command:test)'}, 'hola',
    {language:'ts',value:'a' + String.fromCharCode(96).repeat(3)}, {value:12}, null,
  ], range:range(5,2)});
  assert.equal(hover.contents.length,3);
  assert.ok(hover.contents.every(x => !x.supportHtml && !x.isTrusted));
  assert.ok(hover.contents[0].value.startsWith('\\['));
  assert.ok(hover.contents[2].value.startsWith(String.fromCharCode(96).repeat(4)));
  assert.equal(hover.range, undefined);
  assert.equal(convertHover({contents:[null,{}, {language:'js\nmarkdown', value:'ignored'}]}), undefined);
});

test('the outline filters other files and bounds hierarchical server responses', () => {
  const root = {name:'hola',kind:2,range:range(0,8),selectionRange:range(2,6)};
  root.children = [root];
  const flat = {name:'plano',kind:3,location:{uri,range:range(1,2)}};
  const items = readSymbols([7, {name:'falta'}, flat, {...flat,location:{...flat.location,uri:'file:///x.ts'}},root],uri);
  assert.equal(items.length,34);
  assert.equal(items[0].name,'plano');
  assert.equal(items[1].startColumn,3);
  assert.equal(items[1].selectionEndColumn,7);
  assert.equal(items.at(-1).depth,32);
  assert.equal(readSymbols(Array(3100).fill(flat),uri).length,3000);
});

test('only likely auto-imports resolve before display and the number of calls is bounded', async t => {
  const choices = new NativeCompletions();
  const calls = [];
  global.window = {electronAPI:{lsp:{ request:async (_, raw) => {
    calls.push(raw.label);
    return { additionalTextEdits:[addImport] };
  }}}};
  t.after(() => { delete global.window; });
  const imports = Array.from({length: 7}, (_,i) => ({...item, label:'Saludar'+i, detail:'./lib'+i}));
  const list = choices.read({languages}, model, pos, [item, {...imports[0],label:'otro'}, ...imports], () => true);
  await choices.prepare(list, 'salud', {isCancellationRequested:false});
  assert.deepEqual(calls, ['Saludar0', 'Saludar1', 'Saludar2']);
  assert.equal(list.suggestions[2].additionalTextEdits[0].text,addImport.newText);
  assert.equal(list.suggestions[5].additionalTextEdits,undefined);
});

test('typing, cancellation, reopen and closure invalidate late LSP replies and markers', async t => {
  let completion, hover, publish;
  const requests = [], problems = [], marks = [];
  const bridge = {
    start: async () => true, stop: async () => {}, notification() {},
    request: (name) => new Promise(resolve => requests.push({name,resolve})),
    onDiagnostics: fn => {publish = fn; return {dispose(){}};},
  };
  const editor = {getModels:() => [model], setModelMarkers:(_model, owner, items) => marks.push({owner,items})};
  global.window = {setTimeout, clearTimeout, electronAPI:{lsp:bridge}};
  t.after(async () => {
    lspClient.setProblemsHandler(null);
    await lspClient.stopWorkspace();
    delete global.window;
  });
  await lspClient.startWorkspace('/');
  lspClient.attachMonaco({editor, MarkerSeverity:{Error:8}, languages:{...languages,
    registerCompletionItemProvider:(_, p) => {completion = p;}, registerHoverProvider:(_, p) => {hover = p;},
  }});
  lspClient.setProblemsHandler((file, items) => problems.push({file, items}));
  const file = '/test.ts';
  const token = {isCancellationRequested:false};
  const diagnostic = {uri, version:1, diagnostics:[{range:range(1,2),message:'ejemplo'}]};
  const tick = () => new Promise(resolve => setImmediate(resolve));
  lspClient.openDocument(file, 'before');
  publish({...diagnostic,version:0});
  publish({...diagnostic,uri:'file:///closed.ts'});
  assert.equal(problems.length,0);
  publish(diagnostic);
  assert.equal(problems[0].file,file);
  assert.equal(marks[0].items[0].message, 'ejemplo');

  const choice = completion.provideCompletionItems(model, pos, {triggerKind:0},token);
  const hints = hover.provideHover(model,pos,token);
  const outline = lspClient.fetchDocumentSymbols(file);
  await tick();
  assert.deepEqual(requests.map(q => q.name),['textDocument/completion','textDocument/hover','textDocument/documentSymbol']);
  lspClient.changeDocument(file, 'after');
  publish(diagnostic);
  assert.equal(problems.length,1);
  requests[0].resolve([item]);
  requests[1].resolve({contents:'before'});
  requests[2].resolve([{name:'before',range:range(0,1)}]);
  assert.deepEqual(await Promise.all([choice,hints,outline]),[undefined,undefined,[]]);
  lspClient.closeDocument(file);
  assert.deepEqual(problems.at(-1).items,[]);
  assert.deepEqual(marks.at(-1).items,[]);

  lspClient.openDocument(file,'reopened');
  const previous = hover.provideHover(model,pos,token);
  await tick();
  lspClient.closeDocument(file);
  lspClient.openDocument(file,'second');
  requests.at(-1).resolve({contents:'reopened'});
  assert.equal(await previous,undefined);
  const aborted = hover.provideHover(model,pos,token);
  await tick();
  token.isCancellationRequested = true;
  requests.at(-1).resolve({contents:'ignored'});
  assert.equal(await aborted,undefined);
});
