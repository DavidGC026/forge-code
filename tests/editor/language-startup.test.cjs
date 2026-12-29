'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { lspClient } = require('../../src/lsp/client.ts');

function setup(t) {
  const messages = [];
  const starts = [];
  global.window = { electronAPI: { lsp: {
    start: () => new Promise(resolve => starts.push(resolve)),
    stop: async () => true,
    notification: (method, params) => messages.push([method, params]),
    request: async () => [{name:'saludo', kind:14, range:{start:{line:0,character:0},end:{line:0,character:6}}}],
  } } };
  t.after(async () => { await lspClient.stopWorkspace(); delete global.window; });
  return { messages, starts };
}

test('a document opened during startup reaches TS once, with its latest contents', async t => {
  const {messages, starts} = setup(t);
  const boot = lspClient.startWorkspace('/project');
  lspClient.openDocument('/project/early.ts','old');
  lspClient.changeDocument('/project/early.ts','updated');
  lspClient.openDocument('/project/closed.js','no');
  lspClient.closeDocument('/project/closed.js');
  const outline = lspClient.fetchDocumentSymbols('/project/early.ts');
  assert.equal(messages.length, 0);
  starts[0](true);
  await boot;
  assert.deepEqual(messages, [['textDocument/didOpen',{textDocument:{
    uri:'file:///project/early.ts',languageId:'typescript',version:1,text:'updated',
  }}]]);
  assert.equal((await outline)[0].name,'saludo');
});

test('a failed start cannot be revived by the previous project', async t => {
  const {messages, starts} = setup(t);
  const first = lspClient.startWorkspace('/first');
  lspClient.openDocument('/first/file.ts','first');
  const second = lspClient.startWorkspace('/second');
  lspClient.openDocument('/second/file.ts','second');
  starts[1](false);
  await second;
  starts[0](true);
  await first;
  lspClient.openDocument('/second/late.ts','late');
  assert.deepEqual(messages, []);
});

test('stopping the workspace during initialization drops queued buffers', async t => {
  const {messages, starts} = setup(t);
  const first = lspClient.startWorkspace('/closed');
  lspClient.openDocument('/closed/file.ts','closed');
  await lspClient.stopWorkspace();
  starts[0](true);
  await first;
  assert.deepEqual(messages, []);
});
