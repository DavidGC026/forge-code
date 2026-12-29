'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');
const { createStore } = require('zustand/vanilla');

function setup() {
  const requests = [];
  const src = fs.readFileSync(path.join(__dirname, '../../src/store/slices/marketplaceSlice.ts'), 'utf8');
  const compiled = ts.transpileModule(src, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
  } }).outputText;
  const out = {};
  new Function('exports', 'require', compiled)(out, id => {
    if (id.endsWith('/catalogClient')) return {
      searchOpenVsx: (query, size, offset) => new Promise((resolve, reject) => {
        requests.push({ query, size, offset, resolve, reject });
      }),
    };
    if (id.endsWith('/ipcError')) return require('../../src/store/utils/ipcError.ts');
    throw Error(id);
  });
  const store = createStore(out.createMarketplaceSlice);
  return { requests, state: store.getState, ...store.getState() };
}
const page = (names, nextOffset = null) => ({ total: 4, nextOffset, extensions: names.map(id => ({ id })) });

test('late search responses cannot overwrite the new query or a local filter', async () => {
  const h = setup();
  const old = h.searchMarketplace('a');
  const latest = h.searchMarketplace('b');
  h.requests[0].reject(Error('offline'));
  await old;
  assert.equal(h.state().marketplaceBusy, true);
  assert.equal(h.state().marketplaceError, null);
  h.requests[1].resolve(page(['b']));
  await latest;
  assert.equal(h.state().marketplaceQuery, 'b');
  assert.deepEqual(h.state().marketplaceResults, page(['b']));
  const remote = h.searchMarketplace('another');
  h.clearMarketplace();
  h.requests[2].resolve(page(['another']));
  await remote;
  assert.equal(h.state().marketplaceResults.extensions.length, 0);
  assert.equal(h.state().marketplaceBusy, false);
});

test('pagination retains existing results on failure and deduplicates after retry', async () => {
  const h = setup();
  const first = h.searchMarketplace('a', 2);
  h.requests[0].resolve(page(['a', 'b'], 2));
  await first;
  const more = h.searchMarketplace('a', 2, true);
  await h.searchMarketplace('a', 2, true);
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].offset, 2);
  h.requests[1].reject(Error("Error invoking remote method 'ext:searchOpenVsx': ExtensionInstallError: Sin red"));
  await more;
  assert.equal(h.state().marketplaceError, 'Sin red');
  assert.deepEqual(h.state().marketplaceResults, page(['a', 'b'], 2));
  const retry = h.searchMarketplace('a', 2, true);
  h.requests[2].resolve(page(['b', 'c']));
  await retry;
  assert.deepEqual(h.state().marketplaceResults, page(['a', 'b', 'c']));
  await h.searchMarketplace('a', 2, true);
  assert.equal(h.requests.length, 3);
});
