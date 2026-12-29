'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { associations, refreshTabLanguages } = require('../../src/extensions/languageAssociations.ts');
const { getLanguageFromPath } = require('../../src/types.ts');
const { compileWorkspaceGlob } = require('../../dist-electron/extensions/domain/glob-matcher.js');
const { DocumentSyncService } = require('../../src/extensions/documentSync.ts');

test('language associations prioritize exact names, globs and long suffixes and retire with their owner', t => {
  t.after(() => associations.sync([], compileWorkspaceGlob));
  const sources = [{ enabled: false, languages: [{ id: 'gone', extensions: ['.txt'] }] }, { languages: [
    { id: 'exact', filenames: ['mirador-index.txt', 'Miradorfile'] },
    { id: 'wildcard', filenamePatterns: ['mirador-*.*', '**/special/*.php', '../bad'] },
    { id: 'specific', filenamePatterns: ['mirador-demo.*'] },
    { id: 'short', extensions: ['.txt'] },
    { id: 'long', extensions: ['.mirador.txt'] },
  ] }];
  assert.equal(getLanguageFromPath('example.mirador.txt'), 'plaintext');
  associations.sync(sources, compileWorkspaceGlob);
  for (const [path, id] of [
    ['C:\\w\\Miradorfile', 'exact'], ['mirador-index.txt', 'exact'], ['mirador-demo.txt', 'specific'],
    ['mirador-xyz.txt', 'wildcard'], ['/w/a.txt', 'short'], ['example.MIRADOR.txt', 'long'],
    ['ssh://srv/w/special/demo.php', 'wildcard'], ['/w/other.ts', 'typescript'],
    ['a.constructor', 'plaintext'], ['a.__proto__', 'plaintext'],
  ]) assert.equal(getLanguageFromPath(path), id, path);
  associations.sync([], compileWorkspaceGlob);
  assert.equal(getLanguageFromPath('example.mirador.txt'), 'plaintext');
  assert.equal(getLanguageFromPath('C:\\w\\Dockerfile'), 'dockerfile');
});

test('changing the active extension set updates only real text tabs without replacing their unsaved buffers', () => {
  const text = { path: '/w/prog.mirador', language: 'plaintext', content: 'latest', savedContent: 'old', isUnsaved: true };
  const tabs = [text, { ...text, imageDataUrl: 'x' }, { ...text, extension: {} }, { ...text, gitDiff: {} }];
  const next = refreshTabLanguages(tabs, () => 'mirador');
  assert.deepEqual(next[0], { ...text, language: 'mirador' });
  for (let i = 1; i < next.length; i++) assert.equal(next[i], tabs[i]);
  assert.equal(refreshTabLanguages(next, () => 'mirador'), next);
});

test('changing the language cancels a pending delta and publishes close then open with the new dirty document', () => {
  const messages = [];
  const timers = new Set();
  const sync = new DocumentSyncService({
    send: e => messages.push(e), setTimer: fn => { timers.add(fn); return fn; }, clearTimer: fn => timers.delete(fn),
  });
  const file = { path: '/w/program.foo', language: 'plaintext', content: 'old' };
  sync.syncOpenDocuments([file]);
  sync.change(file.path, 'unsent');
  assert.equal(timers.size, 1);
  const next = { ...file, language: 'foo', content: 'unsent', isUnsaved: true };
  assert.deepEqual(sync.syncOpenDocuments([next]), ['foo']);
  assert.deepEqual(sync.syncOpenDocuments([next]), []);
  assert.equal(timers.size, 0);
  assert.deepEqual(messages.map(m => m.kind), ['open', 'close', 'open']);
  assert.deepEqual(messages.at(-1).document, {
    uri: file.path, languageId: 'foo', content: 'unsent', isDirty: true, version: 1,
  });
});
