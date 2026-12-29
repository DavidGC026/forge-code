'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { parseSearch, selectInstalled, extensionCard, packageCard } = require('../../src/extensions/extensionSearch.ts');
const all = [
  { id: 'forge.es.a', displayName: 'Música', publisher: 'forge.es', description: 'voz', categories: ['Web'], enabled: true, version: '1.0.0' },
  { id: 'forge.b', displayName: 'Comandos', publisher: 'forge', description: 'Texto', categories: [], enabled: false, version: '3.0.0' },
];
const updates = { 'forge.b': '4.0.0' };

test('local filters work with mixed case, multiple words, accents and store scopes', () => {
  assert.deepEqual(parseSearch('  VOZ @ENABLED música ', 'market'), { filter: 'enabled', query: 'VOZ música' });
  assert.deepEqual(parseSearch('@recommended prettier', 'market'), { filter: 'recommended', query: 'prettier' });
  assert.deepEqual(parseSearch('@constructor', 'installed'), { filter: 'installed', query: '@constructor' });
  assert.deepEqual(parseSearch('a @builtin', 'market'), { filter: 'builtin', query: 'a' });
  assert.deepEqual(selectInstalled(all, 'enabled', 'musica web', updates), [all[0]]);
  assert.deepEqual(selectInstalled(all, 'disabled', 'comandos texto', updates), [all[1]]);
  assert.deepEqual(selectInstalled(all, 'updates', '', updates), [all[1]]);
  assert.deepEqual(selectInstalled(all, 'installed', 'FORGE', updates), [all[1], all[0]]);
});

test('a local detail tab has a usable namespace and name without claiming catalog metadata', () => {
  const card = extensionCard(all[0]);
  assert.equal(card.id, all[0].id);
  assert.equal(card.name, 'a');
  assert.equal(card.namespace, 'forge.es');
  assert.equal(card.iconUrl, null);
  assert.equal(card.verified, false);
  assert.equal(extensionCard(card), card);
  assert.equal(packageCard('forge.es.b').namespace, 'forge.es');
  assert.equal(packageCard('forge.es.b').version, '');
});
