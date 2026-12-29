'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isHighlightCancellation } = require('../../src/editor/monacoCancellation.ts');
const { pathToFileUri } = require('../../src/lsp/client.ts');

const base = 'file:///app.asar/node_modules/monaco-editor/min/vs';
const cancelled = (...methods) => {
  const error = new Error('Canceled');
  error.name = 'Canceled';
  error.stack = ['Canceled: Canceled', ...methods.map(m =>
    '    at Object.' + m + ' (' + base + '/editor.api-abc.js:9:23)')].join('\n');
  return error;
};

test('only the bundled editor cancellation stacks are muted across tabs', () => {
  const restored = cancelled('cancel', 'restore', 'restoreViewState');
  const disposed = cancelled('cancel', 'dispose', 'call', 'clear', 'dispose', 'dispose');
  assert.equal(isHighlightCancellation(restored, base), true);
  assert.equal(isHighlightCancellation(disposed, base), true);
  assert.equal(isHighlightCancellation(restored, 'file:///extension'), false);
  assert.equal(isHighlightCancellation(cancelled('cancel', 'restore'), base), false);
  assert.equal(isHighlightCancellation(cancelled('cancel', 'dispose', 'execute', 'call', 'dispose', 'dispose'), base), false);
  assert.equal(isHighlightCancellation(null, base), false);
  restored.message = 'Provider error';
  assert.equal(isHighlightCancellation(restored, base), false);
});

test('editor file URIs encode fragments, query markers, escapes and Unicode as part of the path', () => {
  assert.equal(pathToFileUri('/a/¿y? #% 2.txt'), 'file:///a/%C2%BFy%3F%20%23%25%202.txt');
  assert.equal(pathToFileUri('C:\\foo bar\\#1.ts'), 'file:///C:/foo%20bar/%231.ts');
});
