'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const { readDiagnostics, nativeFilePath, validRange } = require('../../dist-electron/contracts/lsp.js');
const { isAiStreamEvent, isClaudeRequest } = require('../../dist-electron/contracts/workbench.js');
const { themeColors, convertVsCodeTheme } = require('../../src/extensions/themePalette.ts');

const uri = 'file:///proyecto/%C3%A1%20%23.ts';
const range = { start: {line: 1, character: 2}, end: {line: 1, character: 4} };

test('only valid native diagnostics survive the desktop bridge', () => {
  assert.equal(nativeFilePath(uri), '/proyecto/á #.ts');
  assert.equal(nativeFilePath('file:///C:/foo.ts'), 'C:/foo.ts');
  for (const input of ['file:///bad%xx', 'file://host/a.ts', 'file:///a%2Fb', 'file:///a%00.ts',
    'file:///a.ts?x=1', 'file:///a.ts#x', 'memory:///a.ts', 'ssh://host/a.ts', 10]) {
    assert.equal(readDiagnostics({uri: input, diagnostics: []}), undefined);
  }
  assert.equal(readDiagnostics({uri, version: -2, diagnostics: []}), undefined);
  const diagnostics = [null, {range}, {message: {}}, {range, message: 'real', code: 42, severity: 9,
    source: false, tags: [2, 'foo'], extra: true}];
  assert.deepEqual(readDiagnostics({uri, version: 3, diagnostics}),
    {uri, version: 3, diagnostics: [{range, message: 'real', code: 42, tags: [2]}]});
  assert.equal(readDiagnostics({uri, diagnostics: Array(10001).fill({range, message: ''})}).diagnostics.length, 10000);
});

test('malformed or reversed positions cannot reach Monaco', () => {
  assert.equal(validRange(range), true);
  assert.equal(validRange({start: range.end, end: range.start}), false);
  for (const line of [NaN, Infinity, 1.2, -1, 2**31, {}, '1', undefined]) {
    assert.equal(validRange({...range, end:{line, character: 0}}), false);
  }
});

test('chat streams and IDE requests reject unexpected event shapes', () => {
  assert.equal(isAiStreamEvent({event:'delta', data:'hola'}), true);
  assert.equal(isAiStreamEvent({event:'done', data:null}), true);
  for (const data of [false, {}, 0, null, undefined]) assert.equal(isAiStreamEvent({event:'error', data}), false);
  const request = {id: 2, command: 'openFile', args: {filePath:'/a.ts', makeFrontmost: false}};
  assert.equal(isClaudeRequest(request), true);
  for (const partial of [{id: Infinity}, {command: 'arbitrary'}, {args: null}, {args:{startText:[]}}]) {
    assert.equal(isClaudeRequest({...request, ...partial}), false);
  }
});

test('themes share normalized colors and ignore invalid CSS and token rules', () => {
  const theme = {uiTheme:'vs-dark', data: {
    colors: {'editor.foreground':'#ABC', 'editor.background':' #1234 ', invalid:'url(file:)', 'x y':'#fff', other:123},
    tokenColors: [false, null, {scope:['comment', null], settings:{foreground:'#ab1'}}],
  }};
  const colors = {'editor.foreground':'#AABBCC', 'editor.background':'#11223344'};
  assert.deepEqual(themeColors(theme), colors);
  assert.deepEqual(convertVsCodeTheme(theme).colors, colors);
  assert.deepEqual(convertVsCodeTheme(theme).rules, [{token:'comment', foreground:'aabb11'}]);
});
