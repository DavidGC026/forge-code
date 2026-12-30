'use strict';
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { keepsFocus } = require('../../src/store/utils/editorPaths.ts');

const focus = editor => { globalThis.document = { activeElement: { closest: selector => editor && selector === '.monaco-editor' ? {} : null } }; };
afterEach(() => { delete globalThis.document; });

test('mostrar la línea en pausa conserva el foco de la consola y lo pasa entre editores', () => {
  focus(false);
  assert.equal(keepsFocus({ line: 2, preserveFocus: true }), true);
  focus(true);
  assert.equal(keepsFocus({ line: 2, preserveFocus: true }), false);
});

test('abrir un resultado elegido por el usuario enfoca el editor', () => {
  focus(false);
  assert.equal(keepsFocus({ line: 2 }), false);
  assert.equal(keepsFocus(), false);
});
