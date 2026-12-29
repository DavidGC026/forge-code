const assert = require('node:assert/strict');
const test = require('node:test');

const {
  JsonExtensionRegistry,
  decodeInstalledExtensionRecord,
} = require('../../dist-electron/extensions/infrastructure/json-extension-registry.js');

function createHarness(initialConfig = {}) {
  let config = structuredClone(initialConfig);
  let writes = 0;
  const registry = new JsonExtensionRegistry({
    readConfig: () => structuredClone(config),
    writeConfig: (nextConfig) => {
      config = structuredClone(nextConfig);
      writes += 1;
    },
  });
  return {
    registry,
    config: () => structuredClone(config),
    writes: () => writes,
  };
}

function installedRecord(overrides = {}) {
  return {
    id: 'forge-tests.fixture',
    name: 'fixture',
    displayName: 'Fixture',
    publisher: 'forge-tests',
    version: '1.0.0',
    description: '',
    categories: [],
    activationEvents: [],
    extensionKind: [],
    main: null,
    browser: null,
    contributes: [],
    themes: [],
    snippets: [],
    iconThemes: [],
    languages: [],
    dir: '/extensions/forge-tests.fixture',
    ...overrides,
  };
}

test('upsert and remove preserve unrelated Forge configuration', () => {
  const harness = createHarness({ activeTheme: 'forge-dark', remote: { host: 'example' } });
  harness.registry.upsert(installedRecord());

  assert.equal(harness.registry.get('FORGE-TESTS.FIXTURE').version, '1.0.0');
  assert.equal(harness.config().activeTheme, 'forge-dark');
  assert.deepEqual(harness.config().remote, { host: 'example' });
  assert.equal(harness.writes(), 1);

  const removed = harness.registry.remove('forge-tests.fixture');
  assert.equal(removed.id, 'forge-tests.fixture');
  assert.deepEqual(harness.registry.list(), []);
  assert.equal(harness.config().activeTheme, 'forge-dark');
  assert.equal(harness.writes(), 2);
});

test('upsert replaces one extension without dropping other registry entries', () => {
  const first = installedRecord();
  const second = installedRecord({
    id: 'forge-tests.second',
    name: 'second',
    dir: '/extensions/forge-tests.second',
  });
  const harness = createHarness({ extensions: { [first.id]: first } });

  harness.registry.upsert(second);
  assert.deepEqual(
    harness.registry.list().map((extension) => extension.id).sort(),
    ['forge-tests.fixture', 'forge-tests.second'],
  );
});

test('decodes legacy entries that predate the normalized name field', () => {
  const decoded = decodeInstalledExtensionRecord('legacy-publisher.legacy-name', {
    id: 'legacy-publisher.legacy-name',
    displayName: 'Legacy Extension',
    publisher: 'legacy-publisher',
    version: '0.5.0',
    extensionKind: 'workspace',
    contributes: ['themes'],
    themes: [{ label: 'Legacy', uiTheme: 'vs-dark', path: 'theme.json' }],
    dir: '/extensions/legacy-publisher.legacy-name',
  });

  assert.ok(decoded);
  assert.equal(decoded.name, 'legacy-name');
  assert.deepEqual(decoded.extensionKind, ['workspace']);
  assert.deepEqual(decoded.themes, [{
    label: 'Legacy', uiTheme: 'vs-dark', path: 'theme.json',
  }]);
});

test('ignores malformed registry entries instead of leaking invalid domain objects', () => {
  const harness = createHarness({
    extensions: {
      valid: installedRecord(),
      missingDirectory: { id: 'broken.extension' },
      primitive: 'invalid',
    },
  });

  assert.deepEqual(harness.registry.list().map((extension) => extension.id), [
    'forge-tests.fixture',
  ]);
  assert.equal(harness.registry.remove('does.not-exist'), null);
  assert.equal(harness.writes(), 0);
});

test('normalizes legacy mixed-case keys on update and removal', () => {
  const existing = installedRecord({ id: 'forge-tests.fixture' });
  const harness = createHarness({
    extensions: { 'FORGE-TESTS.FIXTURE': existing },
  });

  harness.registry.upsert(installedRecord({ version: '2.0.0' }));
  assert.deepEqual(Object.keys(harness.config().extensions), ['forge-tests.fixture']);
  assert.equal(harness.registry.get('forge-tests.fixture').version, '2.0.0');
  assert.ok(harness.registry.remove('FORGE-TESTS.FIXTURE'));
  assert.deepEqual(harness.config().extensions, {});
});

function installation(t, alter = {}) {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { InstalledContributions } = require('../../dist-electron/extensions/infrastructure/installed-contributions.js');
  const { VscodeManifestReader } = require('../../dist-electron/extensions/infrastructure/vscode-manifest-reader.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-catalog-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const record = installedRecord({
    enabled: false, main: './old.js', contributes: ['views', 'viewsContainers', 'commands', 'languages', 'jsonValidation'],
    commands: [{ command: 'hello', title: 'Mi comando' }], languages: [{ id: 'xyz' }],
  });
  record.dir = path.join(root, record.id, record.version);
  fs.mkdirSync(record.dir, { recursive: true });
  const file = path.join(record.dir, 'package.json');
  fs.writeFileSync(file, JSON.stringify({
    publisher: record.publisher, name: record.name, version: record.version, main: './changed.js',
    contributes: {
      viewsContainers: { activitybar: [{ id: 'test', title: 'Test' }] },
      views: { test: [{ id: 'test.all', name: 'All' }] },
      commands: [{ command: 'hello', title: 'Changed', icon: '$(pass)' }, { command: 'new' }],
      jsonValidation: [{ fileMatch: '.xyzc', url: './schema.json' }],
      languages: [{ id: 'xyz', filenamePatterns: ['*.xyz.*'] }],
    },
    ...alter,
  }));
  let reads = 0;
  const reader = new VscodeManifestReader();
  const contributions = new InstalledContributions(() => root, {
    read: value => { reads++; return reader.read(value); },
  });
  let config = { custom: 17, extensions: { [record.id]: record } };
  const registry = new JsonExtensionRegistry({ contributions,
    readConfig: () => structuredClone(config), writeConfig: value => { config = value; } });
  return { record, registry, file, root, reads: () => reads, config: () => config };
}

test('existing installations recover display data without reinstallation, activation or preference writes', t => {
  const { record, registry, reads, config } = installation(t);
  const current = registry.get(record.id);
  assert.equal(current.enabled, false);
  assert.equal(current.main, './old.js');
  assert.equal(current.commands.length, 1);
  assert.equal(current.commands[0].title, 'Mi comando');
  assert.equal(current.commands[0].icon, 'pass');
  assert.equal(current.views[0].id, 'test.all');
  assert.equal(current.viewsContainers[0].title, 'Test');
  assert.deepEqual(current.languages[0].filenamePatterns, ['*.xyz.*']);
  assert.deepEqual(current.jsonValidation, [{ fileMatch: ['.xyzc'], url: './schema.json' }]);
  assert.equal(config().extensions[record.id].jsonValidation, undefined);
  assert.equal(config().extensions[record.id].views, undefined);
  registry.get(record.id);
  assert.equal(reads(), 1);
  registry.upsert(current);
  assert.equal(config().custom, 17);
  assert.equal(config().extensions[record.id].views.length, 1);
  assert.equal(registry.get(record.id).views[0].name, 'All');
});

test('ignore missing, linked, mismatched and out-of-store manifests during contribution recovery', t => {
  const fs = require('node:fs'), path = require('node:path');
  for (const mode of ['missing', 'mismatch', 'link', 'outside']) {
    const { registry, record, file, root } = installation(t, mode === 'mismatch' ? { version: '2.0.0' } : {});
    if (mode === 'missing') fs.unlinkSync(file);
    if (mode === 'link') {
      fs.renameSync(file, path.join(root, 'other'));
      fs.symlinkSync(path.join(root, 'other'), file);
    }
    if (mode === 'outside') record.dir = root;
    const current = registry.get(record.id);
    assert.equal(current.views, undefined);
    assert.equal(current.main, './old.js');
  }
});

test('upgrades localize existing presentation fields without changing the manifest, defaults or enablement', t => {
  const fs = require('node:fs'), path = require('node:path');
  const { record, registry, config } = installation(t);
  record.contributionSchema = 8;
  record.contributes = ['configuration'];
  record.displayName = '%title%';
  record.configuration = [{ key: 'forge.text', type: 'string', description: '%text%', default: '%title%', enum: null }];
  fs.writeFileSync(path.join(record.dir, 'package.nls.json'), '{"text":"Original","title":"Name"}');
  fs.writeFileSync(path.join(record.dir, 'package.nls.es.json'), '{"title":"Nombre"}');
  const current = registry.get(record.id);
  assert.equal(current.displayName, 'Nombre');
  assert.equal(current.configuration[0].description, 'Original');
  assert.equal(current.configuration[0].default, '%title%');
  assert.equal(current.enabled, false);
  assert.equal(current.main, './old.js');
  assert.equal(config().extensions[record.id].displayName, '%title%');
});

test('una instalación plana recupera ajustes y comandos declarados sin promover permisos ni reescribir preferencias', t => {
  const fs = require('node:fs'), path = require('node:path');
  const { registry, root, record, file, config } = installation(t, {
    main: './old.js',
    capabilities: { untrustedWorkspaces: { supported: true } },
    activationEvents: ['*'],
    contributes: {
      commands: [{ command: 'sample.run', title: 'Ejecutar' }],
      configuration: { properties: { 'sample.enable': { type: 'boolean', default: true } } },
      languages: [{ id: 'ignored' }],
    },
  });
  record.dir = path.join(root, record.id);
  fs.renameSync(file, path.join(record.dir, 'package.json'));
  record.contributes = ['commands', 'configuration'];
  record.commands = [];
  record.languages = [];
  record.contributionSchema = 10;
  const result = registry.get(record.id);
  assert.deepEqual(result.commands.map(c => c.command), ['sample.run']);
  assert.equal(result.configuration[0].default, true);
  assert.deepEqual(result.languages, []);
  assert.equal(result.enabled, false);
  assert.deepEqual(result.activationEvents, []);
  assert.equal(result.capabilities.untrustedWorkspaces.supported, 'unsupported');
  assert.deepEqual(config().extensions[record.id].commands, []);
  assert.equal(config().extensions[record.id].contributionSchema, 10);
});

test('un ejecutable cambiado no añade comandos al inventario antiguo', t => {
  const { registry, record } = installation(t);
  record.commands = [];
  assert.deepEqual(registry.get(record.id).commands, []);
});
