'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { JsonSchemaRegistry } = require('../../src/extensions/jsonSchemas.ts');
const { associations } = require('../../src/extensions/languageAssociations.ts');
const { getLanguageFromPath } = require('../../src/types.ts');
const { compileWorkspaceGlob } = require('../../dist-electron/extensions/domain/glob-matcher.js');

const uri = 'forge-schema://store/test.json';
const resources = [{ uri, schema: { type: 'object' } }];
const owner = { enabled: true, jsonValidation: [{ uri, fileMatch: ['.dotf'] }] };
const custom = { uri: 'preloaded://other' };
function defaults() {
  return { diagnosticsOptions: { validate: true, schemas: [custom] },
    setDiagnosticsOptions(options) { this.diagnosticsOptions = options; } };
}

test('sync keeps foreign schemas, does not refetch unchanged contributions and cleans up on replacement', async () => {
  const sync = new JsonSchemaRegistry();
  const first = defaults(), second = defaults();
  let reads = 0;
  const read = async () => { reads++; return resources; };
  const active = [owner, { enabled: true, jsonValidation: [
    { uri, fileMatch: ['*.json', '!skip.json'] }, { uri: 'forge-schema://missing', fileMatch: ['skip.json'] },
  ] }];
  await sync.sync(first, active, read);
  await sync.sync(first, structuredClone(active), read);
  assert.equal(reads, 1);
  assert.deepEqual(first.diagnosticsOptions, { validate: true, enableSchemaRequest: false,
    schemas: [custom, ...resources,
      { uri: 'forge-schema://match/0', fileMatch: ['.dotf'], schema: { $ref: uri } },
      { uri: 'forge-schema://match/1', fileMatch: ['*.json', '!skip.json'], schema: { $ref: uri } },
    ] });
  await sync.sync(second, [owner], read);
  assert.deepEqual(first.diagnosticsOptions.schemas, [custom]);
  assert.equal(second.diagnosticsOptions.schemas.length, 3);
  await sync.sync(second, [{ ...owner, enabled: false }], read);
  assert.deepEqual(second.diagnosticsOptions.schemas, [custom]);
  assert.equal(reads, 2);
});

test('outdated asynchronous replies do not undo deactivation', async () => {
  const sync = new JsonSchemaRegistry();
  const settings = defaults();
  let release;
  const pending = sync.sync(settings, [owner], () => new Promise(resolve => { release = resolve; }));
  await sync.sync(settings, [], () => assert.fail('no requested resources'));
  release(resources);
  await pending;
  assert.deepEqual(settings.diagnosticsOptions.schemas, [custom]);
});

test('only exact dotfiles infer JSON and explicit extension languages have priority', t => {
  t.after(() => associations.sync([], compileWorkspaceGlob));
  const extra = { enabled: true, jsonValidation: [
    { uri, fileMatch: ['.hidden', '!skip/.hidden'] }, { uri, fileMatch: ['*.cfg', '.config.js'] },
  ] };
  associations.sync([owner, extra], compileWorkspaceGlob);
  assert.equal(getLanguageFromPath('/w/.dotf'), 'json');
  assert.equal(getLanguageFromPath('/w/file.jsonc'), 'json');
  assert.equal(getLanguageFromPath('/w/.config.js'), 'javascript');
  assert.equal(getLanguageFromPath('/w/.hidden'), 'plaintext');
  assert.equal(getLanguageFromPath('/w/x.cfg'), 'plaintext');
  associations.sync([owner, { enabled: true, languages: [{ id: 'other', filenames: ['.dotf'] }] }], compileWorkspaceGlob);
  assert.equal(getLanguageFromPath('/w/.dotf'), 'other');
  associations.sync([{ ...owner, enabled: false }], compileWorkspaceGlob);
  assert.equal(getLanguageFromPath('/w/.dotf'), 'plaintext');
});
