'use strict';

// Loading and activation of real extension code: entry point resolution,
// `require('vscode')` interception and the activation lifecycle, exercised
// against the fixtures in `tests/fixtures/extensions/host`.

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  createOwnerIndex,
  installVscodeModuleHook,
  resolveEntryPoint,
} = require('../../dist-electron/extension-host/module-loader.js');
const {
  ExtensionRuntime,
} = require('../../dist-electron/extension-host/extension-runtime.js');
const {
  UnsupportedApiError,
} = require('../../dist-electron/extension-host/vscode-api/unsupported.js');
const {
  createFsMementoStore,
} = require('../../dist-electron/extension-host/fs-memento-store.js');

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'extensions', 'host');

const descriptorFor = (name, overrides = {}) => ({
  id: `forge-tests.${name}`,
  version: '1.0.0',
  dir: path.join(FIXTURES, name),
  main: readMain(name),
  globalStoragePath: path.join(os.tmpdir(), 'forge-host-tests', 'global', name),
  workspaceStoragePath: null,
  extensionMode: 'test',
  ...overrides,
});

function readMain(name) {
  const manifest = JSON.parse(fs.readFileSync(path.join(FIXTURES, name, 'package.json'), 'utf8'));
  return manifest.main ?? null;
}

const realEntryPointDeps = {
  realpath: (target) => {
    try {
      return fs.realpathSync(target);
    } catch {
      return path.resolve(target);
    }
  },
  isFile: (target) => {
    try {
      return fs.statSync(target).isFile();
    } catch {
      return false;
    }
  },
};

/**
 * Runtime wired to the real module system and the real fixtures, with an
 * in-memory memento store and a fresh `require` cache per activation so one
 * test cannot observe another's module state.
 */
function createRuntime(overrides = {}) {
  const logs = [];
  const unsupported = [];
  const stored = new Map();
  let clock = 1_000;

  const runtime = new ExtensionRuntime({
    apiVersion: '1.90.0',
    workspacePath: '/w',
    moduleSystem: require('node:module'),
    loadModule: (entryPoint) => {
      // Nested modules also retain the facade of the previous test host.
      const directory = path.dirname(require.resolve(entryPoint)) + path.sep;
      for (const file of Object.keys(require.cache)) {
        if (file.startsWith(directory)) delete require.cache[file];
      }
      return require(entryPoint);
    },
    entryPointDeps: realEntryPointDeps,
    mementoStore: {
      read: (scope, descriptor) => ({ ...(stored.get(`${scope}:${descriptor.id}`) ?? {}) }),
      write: (scope, descriptor, state) => stored.set(`${scope}:${descriptor.id}`, { ...state }),
    },
    joinPath: (...segments) => path.join(...segments),
    now: () => (clock += 5),
    log: (level, message, extensionId) => logs.push({ level, message, extensionId }),
    reportUnsupportedApi: (api, extensionId) => unsupported.push({ api, extensionId }),
    ...overrides,
  });

  return { runtime, logs, unsupported, stored };
}

// ── Entry point resolution ──────────────────────────────────────────────

test('a declared entry point inside the extension resolves to its file', () => {
  const resolution = resolveEntryPoint(descriptorFor('healthy'), realEntryPointDeps);

  assert.equal(resolution.ok, true);
  assert.equal(resolution.entryPoint, path.join(FIXTURES, 'healthy', 'out', 'extension.js'));
});

test('an entry point escaping the install directory is rejected, not loaded', () => {
  const resolution = resolveEntryPoint(descriptorFor('escaping'), realEntryPointDeps);

  assert.equal(resolution.ok, false);
  assert.equal(resolution.failure.code, 'outside-extension');
});

test('an absolute `main` is still resolved against the extension directory', () => {
  const resolution = resolveEntryPoint(
    descriptorFor('healthy', { main: '/etc/passwd' }),
    realEntryPointDeps,
  );

  assert.equal(resolution.ok, false);
  assert.equal(resolution.failure.code, 'outside-extension');
});

test('a symlink pointing out of the extension is caught on the real path', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-symlink-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const outside = path.join(root, 'outside.js');
  const dir = path.join(root, 'ext');
  fs.mkdirSync(dir);
  fs.writeFileSync(outside, 'module.exports = {};');
  fs.symlinkSync(outside, path.join(dir, 'extension.js'));

  const resolution = resolveEntryPoint(
    { ...descriptorFor('healthy'), dir, main: './extension.js' },
    realEntryPointDeps,
  );

  assert.equal(resolution.ok, false);
  assert.equal(resolution.failure.code, 'outside-extension', 'containment is checked after realpath');
});

test('a missing entry point reports not-found, distinct from escaping', () => {
  const resolution = resolveEntryPoint(
    descriptorFor('healthy', { main: './out/missing.js' }),
    realEntryPointDeps,
  );

  assert.equal(resolution.ok, false);
  assert.equal(resolution.failure.code, 'not-found');
});

test('an extension without `main` says so instead of guessing a file', () => {
  const resolution = resolveEntryPoint(descriptorFor('healthy', { main: null }), realEntryPointDeps);

  assert.equal(resolution.ok, false);
  assert.equal(resolution.failure.code, 'no-main');
});

test('an extensionless `main` resolves through .js and index.js like node does', () => {
  const extensionless = resolveEntryPoint(
    descriptorFor('healthy', { main: './out/extension' }),
    realEntryPointDeps,
  );
  assert.equal(extensionless.ok, true);

  const directory = resolveEntryPoint(
    descriptorFor('silent', { main: './out' }),
    realEntryPointDeps,
  );
  assert.equal(directory.ok, false, 'out/ has no index.js, so nothing is invented');
});

// ── require('vscode') ───────────────────────────────────────────────────

test('the owner index attributes a file to its extension, longest root first', () => {
  const index = createOwnerIndex([
    { ...descriptorFor('healthy'), dir: '/store/outer' },
    { ...descriptorFor('silent'), id: 'forge-tests.inner', dir: '/store/outer/nested' },
  ]);

  assert.equal(index.ownerOf('/store/outer/out/extension.js'), 'forge-tests.healthy');
  assert.equal(
    index.ownerOf('/store/outer/nested/out/extension.js'),
    'forge-tests.inner',
    'a nested install is not swallowed by its parent',
  );
  assert.equal(index.ownerOf('/elsewhere/file.js'), null);
  assert.equal(index.ownerOf(null), null);
});

test('the hook only intercepts vscode and restores the module system on uninstall', () => {
  const calls = [];
  const moduleSystem = {
    _load(request) {
      calls.push(request);
      return `real:${request}`;
    },
  };
  const uninstall = installVscodeModuleHook({
    moduleSystem,
    ownerIndex: createOwnerIndex([{ ...descriptorFor('healthy'), dir: '/store/ext' }]),
    apiFor: (id) => ({ id }),
  });

  assert.deepEqual(
    moduleSystem._load('vscode', { filename: '/store/ext/out/extension.js' }, false),
    { id: 'forge-tests.healthy' },
  );
  assert.equal(moduleSystem._load('fs', { filename: '/store/ext/out/extension.js' }, false), 'real:fs');
  assert.deepEqual(calls, ['fs'], 'only non-vscode requests reach the original loader');

  uninstall();
  assert.equal(moduleSystem._load('vscode', { filename: '/store/ext/x.js' }, false), 'real:vscode');
});

test('require("vscode") from unowned code is refused rather than misattributed', () => {
  const orphans = [];
  const moduleSystem = { _load: () => 'real' };
  installVscodeModuleHook({
    moduleSystem,
    ownerIndex: createOwnerIndex([]),
    apiFor: () => ({}),
    onOrphanRequire: (filename) => orphans.push(filename),
  });

  assert.throws(
    () => moduleSystem._load('vscode', { filename: '/somewhere/else.js' }, false),
    /no pertenece a ninguna extensión/,
  );
  assert.deepEqual(orphans, ['/somewhere/else.js']);
});

// ── Activation ──────────────────────────────────────────────────────────

test('a healthy fixture loads, gets its own vscode facade and activates', async (t) => {
  const { runtime, stored } = createRuntime();
  runtime.setExtensions([descriptorFor('healthy')]);
  t.after(() => runtime.deactivateAll());

  const result = await runtime.activate('forge-tests.healthy');

  assert.equal(result.id, 'forge-tests.healthy');
  assert.equal(result.status, 'active');
  assert.ok(result.durationMs >= 0);
  assert.deepEqual(result.exports.sort(), ['mode', 'trace', 'uri', 'version']);
  assert.equal(runtime.statusOf('forge-tests.healthy'), 'active');

  // The fixture recorded what it saw through the facade it was handed.
  const loaded = require(path.join(FIXTURES, 'healthy', 'out', 'extension.js'));
  assert.deepEqual(loaded.trace, ['activate', 'event:ping']);
  assert.deepEqual(
    stored.get('global:forge-tests.healthy'),
    { runs: 1 },
    'globalState.update persisted through the injected store',
  );
});

test('activation runs once per generation and concurrent requests share it', async (t) => {
  const { runtime } = createRuntime();
  runtime.setExtensions([descriptorFor('healthy')]);
  t.after(() => runtime.deactivateAll());

  const [first, second] = await Promise.all([
    runtime.activate('forge-tests.healthy'),
    runtime.activate('forge-tests.healthy'),
  ]);
  const third = await runtime.activate('forge-tests.healthy');

  assert.equal(first.status, 'active');
  assert.equal(second.status, 'active');
  assert.equal(third.status, 'active');
  const loaded = require(path.join(FIXTURES, 'healthy', 'out', 'extension.js'));
  assert.equal(
    loaded.trace.filter((entry) => entry === 'activate').length,
    1,
    'activate() ran exactly once',
  );
});

test('an extension that throws fails alone and releases what it registered', async (t) => {
  const { runtime, logs } = createRuntime();
  runtime.setExtensions([descriptorFor('throwing'), descriptorFor('healthy')]);
  t.after(() => runtime.deactivateAll());

  await assert.rejects(runtime.activate('forge-tests.throwing'), (err) => {
    assert.equal(err.code, 'ACTIVATION_FAILED');
    assert.match(err.message, /revienta a propósito/);
    return true;
  });

  assert.equal(runtime.statusOf('forge-tests.throwing'), 'failed');
  const throwing = require(path.join(FIXTURES, 'throwing', 'out', 'extension.js'));
  assert.deepEqual(throwing.released, ['released'], 'its disposables were released');
  assert.ok(logs.some((entry) => entry.level === 'error'), 'the failure is logged');

  // The rest of the generation is untouched.
  const healthy = await runtime.activate('forge-tests.healthy');
  assert.equal(healthy.status, 'active');
});

test('a failed extension stays failed for the generation instead of retrying blindly', async (t) => {
  const { runtime } = createRuntime();
  runtime.setExtensions([descriptorFor('throwing')]);
  t.after(() => runtime.deactivateAll());

  await assert.rejects(runtime.activate('forge-tests.throwing'));
  await assert.rejects(runtime.activate('forge-tests.throwing'), (err) => {
    assert.equal(err.code, 'ACTIVATION_FAILED');
    return true;
  });

  const throwing = require(path.join(FIXTURES, 'throwing', 'out', 'extension.js'));
  assert.equal(throwing.released.length, 1, 'activate() was not attempted twice');
});

test('an unsupported API surfaces as a typed error and is reported for compatibility', async (t) => {
  const { runtime, unsupported } = createRuntime();
  runtime.setExtensions([descriptorFor('unsupported')]);
  t.after(() => runtime.deactivateAll());

  await assert.rejects(runtime.activate('forge-tests.unsupported'), (err) => {
    assert.equal(err.code, 'ACTIVATION_FAILED');
    assert.match(err.message, /vscode\.window\.registerTerminalLinkProvider/);
    return true;
  });
  assert.deepEqual(unsupported, [
    { api: 'window.registerTerminalLinkProvider', extensionId: 'forge-tests.unsupported' },
  ]);
});

test('a main without activate() counts as active without running anything', async (t) => {
  const { runtime, logs } = createRuntime();
  runtime.setExtensions([descriptorFor('silent')]);
  t.after(() => runtime.deactivateAll());

  const result = await runtime.activate('forge-tests.silent');

  assert.equal(result.status, 'active');
  assert.deepEqual(result.exports, [], 'nothing was returned, so nothing is published');
  assert.ok(logs.some((entry) => entry.level === 'debug'));
});

test('an entry point that escapes fails activation with the reason, not a load', async (t) => {
  const { runtime } = createRuntime();
  runtime.setExtensions([descriptorFor('escaping')]);
  t.after(() => runtime.deactivateAll());

  await assert.rejects(runtime.activate('forge-tests.escaping'), (err) => {
    assert.equal(err.code, 'ACTIVATION_FAILED');
    assert.match(err.message, /resuelve fuera de su directorio/);
    return true;
  });
});

test('an id outside this generation is refused instead of looked up on disk', async () => {
  const { runtime } = createRuntime();
  runtime.setExtensions([descriptorFor('healthy')]);

  await assert.rejects(runtime.activate('forge-tests.unknown'), (err) => {
    assert.equal(err.code, 'INVALID_PAYLOAD');
    assert.match(err.message, /no forma parte de esta generación/);
    return true;
  });
});

test('deactivate runs the extension hook and disposes its subscriptions', async () => {
  const { runtime } = createRuntime();
  runtime.setExtensions([descriptorFor('healthy')]);

  await runtime.activate('forge-tests.healthy');
  await runtime.deactivate('forge-tests.healthy');

  const loaded = require(path.join(FIXTURES, 'healthy', 'out', 'extension.js'));
  assert.deepEqual(loaded.trace, ['activate', 'event:ping', 'deactivate', 'disposed']);
  assert.equal(runtime.statusOf('forge-tests.healthy'), 'inactive');

  // Idempotent: deactivating twice must not re-run anything.
  await runtime.deactivate('forge-tests.healthy');
  assert.equal(loaded.trace.filter((entry) => entry === 'deactivate').length, 1);
});

test('deactivateAll unhooks require("vscode") so the module system is left clean', async () => {
  const moduleSystem = { _load: (request) => `real:${request}` };
  const { runtime } = createRuntime({ moduleSystem });
  runtime.setExtensions([descriptorFor('healthy')]);
  assert.notEqual(
    moduleSystem._load('vscode', { filename: path.join(FIXTURES, 'healthy', 'out', 'extension.js') }, false),
    'real:vscode',
  );

  await runtime.deactivateAll();

  assert.equal(moduleSystem._load('vscode', { filename: 'x' }, false), 'real:vscode');
});

// ── Storage adapter ─────────────────────────────────────────────────────

test('the fs memento store writes inside the directory main assigned', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-memento-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createFsMementoStore();
  const descriptor = {
    ...descriptorFor('healthy'),
    globalStoragePath: path.join(root, 'global', 'forge-tests.healthy'),
  };

  store.write('global', descriptor, { runs: 2 });

  assert.deepEqual(store.read('global', descriptor), { runs: 2 });
  assert.deepEqual(
    fs.readdirSync(descriptor.globalStoragePath),
    ['state.json'],
    'the host never derives a path of its own',
  );

  fs.writeFileSync(path.join(descriptor.globalStoragePath, 'state.json'), '{ not json');
  assert.deepEqual(store.read('global', descriptor), {}, 'corrupt storage reads empty');
});

test('without a workspace, workspace state stays in memory instead of leaking to disk', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-memento-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createFsMementoStore();
  const descriptor = {
    ...descriptorFor('healthy'),
    globalStoragePath: path.join(root, 'global'),
    workspaceStoragePath: null,
  };

  store.write('workspace', descriptor, { open: true });

  assert.deepEqual(store.read('workspace', descriptor), { open: true });
  assert.equal(fs.existsSync(root) && fs.readdirSync(root).length, 0, 'nothing was written');
});

test('the unsupported error names the API and its extension for the report', () => {
  const error = new UnsupportedApiError('window.createTreeView', 'forge-tests.demo');
  assert.match(error.message, /vscode\.window\.createTreeView/);
  assert.match(error.message, /forge-tests\.demo/);
});

// ── Commands (increment 3.3) ────────────────────────────────────────────

test('registered commands are announced to main and run with their args', async (t) => {
  const bridge = [];
  const { runtime } = createRuntime({
    commandBridge: {
      register: (command, extensionId) => bridge.push(['register', command, extensionId]),
      unregister: (command, extensionId) => bridge.push(['unregister', command, extensionId]),
    },
  });
  runtime.setExtensions([descriptorFor('commanding')]);
  t.after(() => runtime.deactivateAll());

  await runtime.activate('forge-tests.commanding');

  assert.deepEqual(bridge, [
    ['register', 'fixture.greet', 'forge-tests.commanding'],
    ['register', 'fixture.explode', 'forge-tests.commanding'],
    ['register', 'fixture.leaked', 'forge-tests.commanding'],
  ], 'main learns the ids, never the handlers');

  assert.equal(await runtime.executeCommand('fixture.greet', ['Forge']), 'hola, Forge');
  assert.deepEqual(runtime.registeredCommands().sort(), [
    'fixture.explode',
    'fixture.greet',
    'fixture.leaked',
  ]);
});

test('a command that throws surfaces its error without unregistering itself', async (t) => {
  const { runtime } = createRuntime();
  runtime.setExtensions([descriptorFor('commanding')]);
  t.after(() => runtime.deactivateAll());
  await runtime.activate('forge-tests.commanding');

  await assert.rejects(runtime.executeCommand('fixture.explode'), /el comando revienta/);

  assert.equal(
    await runtime.executeCommand('fixture.greet'),
    'hola, mundo',
    'the extension stays usable after one command failed',
  );
});

test('an unknown command is COMMAND_NOT_FOUND, not a silent undefined', async (t) => {
  const { runtime } = createRuntime();
  runtime.setExtensions([descriptorFor('commanding')]);
  t.after(() => runtime.deactivateAll());
  await runtime.activate('forge-tests.commanding');

  await assert.rejects(runtime.executeCommand('fixture.nope'), (err) => {
    assert.equal(err.code, 'COMMAND_NOT_FOUND');
    return true;
  });
});

test('deactivate unregisters every command, including what the extension forgot', async () => {
  const bridge = [];
  const { runtime } = createRuntime({
    commandBridge: {
      register: () => undefined,
      unregister: (command) => bridge.push(command),
    },
  });
  runtime.setExtensions([descriptorFor('commanding')]);
  await runtime.activate('forge-tests.commanding');

  await runtime.deactivate('forge-tests.commanding');

  assert.deepEqual(bridge.sort(), ['fixture.explode', 'fixture.greet', 'fixture.leaked']);
  assert.deepEqual(runtime.registeredCommands(), []);
});

test('a failed activation takes its half-registered commands with it', async (t) => {
  const { runtime } = createRuntime({
    loadModule: () => ({
      activate: (context) => {
        const vscode = require('node:module')._load('vscode', { filename: path.join(FIXTURES, 'commanding', 'out', 'extension.js') }, false);
        context.subscriptions.push(vscode.commands.registerCommand('half.done', () => 'x'));
        throw new Error('a medias');
      },
    }),
  });
  runtime.setExtensions([descriptorFor('commanding')]);
  t.after(() => runtime.deactivateAll());

  await assert.rejects(runtime.activate('forge-tests.commanding'));

  assert.deepEqual(
    runtime.registeredCommands(),
    [],
    'a command pointing at an extension that never finished loading is worse than none',
  );
});

test('a duplicate command id is refused instead of hijacking the first', async (t) => {
  const { runtime } = createRuntime({
    loadModule: () => ({
      activate: (context) => {
        const moduleSystem = require('node:module');
        const vscode = moduleSystem._load('vscode', { filename: path.join(FIXTURES, 'commanding', 'out', 'extension.js') }, false);
        context.subscriptions.push(vscode.commands.registerCommand('dup.id', () => 'first'));
        vscode.commands.registerCommand('dup.id', () => 'second');
      },
    }),
  });
  runtime.setExtensions([descriptorFor('commanding')]);
  t.after(() => runtime.deactivateAll());

  await assert.rejects(runtime.activate('forge-tests.commanding'), /ya está registrado/);
});

test('executeCommand reaches the host own commands and refuses workbench ones', async (t) => {
  const { runtime, unsupported } = createRuntime();
  runtime.setExtensions([descriptorFor('commanding')]);
  t.after(() => runtime.deactivateAll());
  await runtime.activate('forge-tests.commanding');

  const api = require('node:module')._load(
    'vscode',
    { filename: path.join(FIXTURES, 'commanding', 'out', 'extension.js') },
    false,
  );

  assert.equal(await api.commands.executeCommand('fixture.greet', 'API'), 'hola, API');
  assert.deepEqual((await api.commands.getCommands()).sort(), [
    'fixture.explode',
    'fixture.greet',
    'fixture.leaked',
    'setContext',
    'vscode.openWith',
  ]);
  assert.throws(() => api.commands.registerCommand('vscode.openWith', () => null), /reservado/);
  assert.throws(() => api.commands.registerCommand('setContext', () => null), /reservado/);

  await assert.rejects(api.commands.executeCommand('workbench.action.files.save'), (err) => {
    assert.equal(err.code, 'COMMAND_NOT_FOUND');
    return true;
  });
  assert.deepEqual(unsupported, [
    { api: 'commands.executeCommand', extensionId: 'forge-tests.commanding' },
  ]);
});

// ── window.showMessage y workspace.getConfiguration (increment 3.4) ──────

test('showInformationMessage asks main and resolves with what the user picked', async (t) => {
  const asked = [];
  const { runtime } = createRuntime({
    request: async (method, payload, extensionId) => {
      asked.push({ method, payload, extensionId });
      return { selected: 'Sí' };
    },
    configuration: () => ({ 'messaging.greeting': 'buenas' }),
  });
  runtime.setExtensions([descriptorFor('messaging')]);
  t.after(() => runtime.deactivateAll());

  await runtime.activate('forge-tests.messaging');

  assert.deepEqual(asked, [{
    method: 'window.showMessage',
    payload: {
      severity: 'info',
      message: 'buenas, mundo',
      items: ['Sí', 'No'],
      modal: false,
    },
    extensionId: 'forge-tests.messaging',
  }]);
});

test('configuration is read synchronously from the snapshot main shipped', async (t) => {
  let picked;
  const { runtime } = createRuntime({
    request: async () => ({ selected: undefined }),
    configuration: () => ({ 'messaging.greeting': 'qué tal' }),
  });
  runtime.setExtensions([descriptorFor('messaging')]);
  t.after(() => runtime.deactivateAll());

  await runtime.activate('forge-tests.messaging');
  const api = require('node:module')._load(
    'vscode',
    { filename: path.join(FIXTURES, 'messaging', 'out', 'extension.js') },
    false,
  );
  const config = api.workspace.getConfiguration('messaging');

  assert.equal(config.get('greeting'), 'qué tal');
  assert.equal(config.get('nope', 'fallback'), 'fallback', 'the default is used when unset');
  assert.equal(config.has('greeting'), true);
  assert.equal(config.has('nope'), false);
  assert.deepEqual(config.inspect('greeting'), {
    key: 'messaging.greeting',
    globalValue: 'qué tal',
  });
  assert.equal(picked, undefined);

  // Without a section the keys are read whole, which is how extensions
  // reading another extension's settings do it.
  assert.equal(api.workspace.getConfiguration().get('messaging.greeting'), 'qué tal');
});

test('writing configuration from an extension is refused, and reported', async (t) => {
  const { runtime, unsupported } = createRuntime({
    request: async () => ({ selected: undefined }),
    configuration: () => ({}),
  });
  runtime.setExtensions([descriptorFor('messaging')]);
  t.after(() => runtime.deactivateAll());
  await runtime.activate('forge-tests.messaging');

  const api = require('node:module')._load(
    'vscode',
    { filename: path.join(FIXTURES, 'messaging', 'out', 'extension.js') },
    false,
  );

  await assert.rejects(api.workspace.getConfiguration('messaging').update('greeting', 'x'), (err) => {
    assert.equal(err.code, 'UNSUPPORTED_API');
    return true;
  });
  assert.deepEqual(unsupported, [
    { api: 'workspace.getConfiguration().update', extensionId: 'forge-tests.messaging' },
  ]);
});

test('without a channel to main, showMessage fails typed instead of hanging', async (t) => {
  const { runtime, unsupported } = createRuntime({ configuration: () => ({}) });
  runtime.setExtensions([descriptorFor('messaging')]);
  t.after(() => runtime.deactivateAll());

  await assert.rejects(runtime.activate('forge-tests.messaging'), (err) => {
    assert.equal(err.code, 'UNSUPPORTED_API');
    return true;
  });
  assert.equal(unsupported.length, 1);
});

test('the workbench fixture publishes output and asks two questions without holding up other extensions', async t => {
  const { WorkbenchUi } = require('../../dist-electron/extensions/application/workbench-ui.js');
  const id = 'forge-tests.workbench';
  const ui = new WorkbenchUi({
    changed() {}, callback: async (owner, event) => runtime.acceptUiEvent(owner, event),
    canInteract: () => true, trusted: () => true, clipboard: {},
  });
  const { runtime, unsupported } = createRuntime({
    request: (method, payload, owner) => {
      assert.equal(method, 'window.ui');
      return ui.handle(owner, payload);
    },
  });
  ui.begin([id]);
  runtime.setExtensions([descriptorFor('workbench'), descriptorFor('healthy')]);
  t.after(() => runtime.deactivateAll());
  await runtime.activate(id);
  const result = runtime.executeCommand('fixture.pick', []);
  await new Promise(resolve => setImmediate(resolve));
  const [pick] = ui.snapshot().prompts;
  assert.equal(pick.question.type, 'pick');
  assert.equal((await runtime.activate('forge-tests.healthy')).status, 'active');
  await ui.act({ key: pick.key, action: 'pick', indices: [2] });
  await new Promise(resolve => setImmediate(resolve));
  const [input] = ui.snapshot().prompts;
  assert.equal((await ui.act({ key: input.key, action: 'input', value: 'a' })).ok, false);
  await ui.act({ key: input.key, action: 'input', value: 'Norte' });
  assert.deepEqual(await result, [73]);
  assert.match(ui.snapshot().channels[0].text, /Norte \/ 73/);
  assert.deepEqual(unsupported, []);
  await runtime.deactivate(id);
  assert.equal(ui.snapshot().channels.length, 0);
});

test('context.secrets uses the owner recorded by the runtime and never logs a supplied value', async t => {
  const id = 'forge-tests.secrets';
  const records = new Map();
  const { runtime, logs } = createRuntime({
    request: async (method, request, owner) => {
      assert.equal(method, 'storage.secrets');
      assert.equal(owner, id);
      if (request.op === 'store') {
        records.set(request.key, request.value);
        return { changed: true };
      }
      if (request.op === 'delete') return { changed: records.delete(request.key) };
      return { found: records.has(request.key), value: records.get(request.key) };
    },
  });
  runtime.setExtensions([descriptorFor('secrets')]);
  t.after(() => runtime.deactivateAll());
  await runtime.activate(id);
  const run = action => runtime.executeCommand('fixture.secret', [action, 'test-name', 'sample-only']);
  assert.deepEqual(await run('store'), { matches: true, missing: false, changes: 1 });
  await runtime.deactivate(id);
  await runtime.activate(id);
  assert.deepEqual(await run('read'), { matches: true, missing: false, changes: 0 });
  assert.deepEqual(await run('delete'), { matches: false, missing: true, changes: 1 });
  assert.doesNotMatch(JSON.stringify(logs), /test-name|sample-only/);
});

test('a background edit and immediate save keep the command owner and synchronized version', async t => {
  const owner = 'forge-tests.save';
  const uri = '/work/background.txt';
  const requests = [];
  const { runtime } = createRuntime({
    request: async (method, params, extensionId) => {
      assert.equal(extensionId, owner);
      requests.push(method);
      await new Promise(resolve => setImmediate(resolve));
      if (method === 'editors.show') {
        runtime.documents.open({ uri, languageId: 'plaintext', content: 'original', version: 1, isDirty: false });
        runtime.editors.sync([{ uri, viewColumn: 1, selections: [] }], null);
        return { shown: true };
      }
      if (method === 'workspace.applyEdit') {
        assert.equal(params.files[0].version, 1);
        runtime.documents.change(uri, { content: 'edited original', version: 2, isDirty: true });
        return { applied: true };
      }
      assert.equal(method, 'documents.save');
      assert.deepEqual(params, { uri, version: 2 });
      runtime.documents.save(uri);
      return { saved: true };
    },
  });
  runtime.setExtensions([descriptorFor('save')]);
  t.after(() => runtime.deactivateAll());
  await runtime.activate(owner);
  assert.deepEqual(await runtime.executeCommand('fixture.editFile', [uri, true]), {
    edited: true, saved: true, dirty: false, version: 2, active: false,
  });
  assert.deepEqual(requests, ['editors.show', 'workspace.applyEdit', 'documents.save']);
});

test('events restore the subscribing extension across await even if fired by a different extension', async () => {
  const { asExtension, currentExtension } = require('../../dist-electron/extension-host/owner.js');
  const { EventEmitter } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
  const event = new EventEmitter();
  const subjects = [];
  for (const owner of ['a', 'b']) asExtension(owner, () => event.event(async () => {
    await Promise.resolve();
    subjects.push(currentExtension());
  }));
  asExtension('c', () => event.fire(true));
  await Promise.resolve();
  assert.deepEqual(subjects, ['a', 'b']);
  assert.equal(currentExtension(), undefined);
});

test('language fixture publishes a warning and removes it on change and deactivation', async t => {
  const owner = 'forge-tests.language';
  const uri = '/work/review.ts';
  const updates = [];
  const { runtime } = createRuntime({
    documents: [{ uri, languageId: 'typescript', content: '// FIXME', version: 1, isDirty: false }],
    request: async (method, update, id) => { updates.push({ method, update, id }); },
  });
  runtime.setExtensions([descriptorFor('language')]);
  t.after(() => runtime.deactivateAll());
  await runtime.activate(owner);
  const first = updates.find(e => e.method === 'languages.diagnostics');
  assert.equal(first.id, owner);
  assert.equal(first.update.items[0].startCharacter, 3);
  assert.equal(first.update.items[0].code, 'FIXME');
  runtime.documents.change(uri, { content: '// done', version: 2 });
  await Promise.resolve();
  assert.deepEqual(updates.at(-1).update.items, []);
  runtime.documents.change(uri, { content: '// FIXME', version: 3 });
  await Promise.resolve();
  assert.equal(await runtime.executeCommand('fixture.diagnostics'), 1);
  await runtime.deactivate(owner);
  assert.deepEqual(updates.filter(e => e.method === 'languages.diagnostics').at(-1).update.items, []);
});

test('language fixture loads in the real host and answers all primary providers', async t => {
  const owner = 'forge-tests.language';
  const uri = '/work/code.txt';
  const registrations = [];
  const { runtime } = createRuntime({
    documents: [{ uri, languageId: 'plaintext', content: 'sum=3  ', version: 1, isDirty: false }],
    request: async (method, update, id) => {
      if (method === 'languages.register') registrations.push({ ...update, owner: id });
    },
  });
  runtime.setExtensions([descriptorFor('language')]);
  t.after(() => runtime.deactivateAll());
  await runtime.activate(owner);
  const call = async (kind, input = {}) => {
    const registration = registrations.find(r => r.definition?.kind === kind);
    assert.equal(registration.owner, owner);
    const result = await runtime.providers.provide(owner, {
      id: registration.definition.id, requestId: 1, uri, version: 1, input: { position: { line: 0, character: 2 }, ...input },
    });
    assert.equal(result?.kind, kind);
    return result.value;
  };
  assert.match((await call('hover')).contents[0], /Ayuda de Forge/);
  assert.equal((await call('completion')).items[0].snippet, true);
  assert.equal((await call('signature')).signatures[0].parameters.length, 2);
  assert.equal((await call('format'))[0].newText, 'sum = 3');
  const range = { startLine: 0, startCharacter: 0, endLine: 0, endCharacter: 3 };
  assert.equal((await call('rangeFormat', { range }))[0].newText, 'SUM');
  assert.equal((await call('typeFormat', { triggerCharacter: ';' }))[0].newText, ' ');
  await runtime.deactivate(owner);
  assert.deepEqual(registrations.filter(r => r.op === 'dispose').map(r => r.id).sort(),
    registrations.filter(r => r.op === 'register').map(r => r.definition.id).sort());
});

test('status fixture executes its command with host-only arguments and follows the active language', async t => {
  const { WorkbenchUi } = require('../../dist-electron/extensions/application/workbench-ui.js');
  const owner = 'forge-tests.status';
  const ui = new WorkbenchUi({
    changed() {}, callback: async (id, event) => runtime.acceptUiEvent(id, event),
    canInteract: () => true, trusted: () => true, clipboard: {},
  });
  const uri = '/w/report.txt';
  const { runtime } = createRuntime({
    request: (method, payload, id) => ui.handle(id, structuredClone(payload)),
    documents: [{ uri, content: 'data', languageId: 'plaintext', version: 1, isDirty: false }],
  });
  ui.begin([owner]);
  runtime.setExtensions([descriptorFor('status')]);
  t.after(() => runtime.deactivateAll());
  await runtime.activate(owner);
  const [item] = ui.snapshot().status;
  assert.equal(item.label, '$(check) Revisar');
  assert.equal(item.owner, owner);
  assert.equal((await ui.act({ action: 'run', key: item.key, stamp: item.stamp })).ok, true);
  assert.equal(ui.snapshot().status[0].label, '$(check) Revisado 1');
  runtime.editors.sync([{ uri, viewColumn: 1, selections: [] }], uri);
  await Promise.resolve();
  assert.equal(ui.snapshot().status.find(s => s.right).label, 'Texto simple');
  runtime.editors.sync([], null);
  assert.ok(!ui.snapshot().status.some(s => s.right));
  await runtime.deactivate(owner);
  assert.deepEqual(ui.snapshot().status, []);
});

test('language fixture answers the nine navigation providers with the live workspace', async t => {
  const owner = 'forge-tests.language';
  const uri = '/w/origen.txt';
  const ids = new Map();
  const { runtime } = createRuntime({
    documents: [{ uri, languageId: 'plaintext', content: 'ver destino\notro destino\nfin', version: 1, isDirty: false }],
    request: async (method, update) => {
      if (method === 'languages.register' && update.op === 'register') ids.set(update.definition.kind, update.definition.id);
    },
  });
  runtime.setExtensions([descriptorFor('language')]);
  t.after(() => runtime.deactivateAll());
  await runtime.activate(owner);
  let sequence = 0;
  const position = { line: 0, character: 6 };
  const call = async (kind, extra = {}) => {
    const out = await runtime.providers.provide(owner, {
      id: ids.get(kind), requestId: ++sequence, uri, version: 1, input: { position, ...extra },
    });
    assert.equal(out?.kind, kind);
    return out.value;
  };
  assert.equal((await call('definition'))[0].uri, '/w/definición final.txt');
  assert.equal((await call('implementation'))[0].selection.startCharacter, 2);
  assert.equal((await call('declaration'))[0].uri, uri);
  assert.equal((await call('typeDefinition'))[0].range.startCharacter, 4);
  assert.equal((await call('references', { includeDeclaration: true })).length, 3);
  assert.equal((await call('references', { includeDeclaration: false })).length, 2);
  assert.equal((await call('symbols'))[0].children[1].name, 'Destino 2');
  assert.equal((await call('highlights'))[0].kind, 1);
  assert.deepEqual((await call('folding'))[0], { start: 0, end: 2, kind: 3 });
  assert.equal((await call('selections', { positions: [position] }))[0].length, 2);
});

test('el inventario de la generación expone solo paquetes admitidos y corta activaciones circulares', async () => {
  const { ExtensionDirectory } = require('../../dist-electron/extension-host/vscode-api/extensions.js');
  const { OwnedEvents } = require('../../dist-electron/extension-host/vscode-api/owned-events.js');
  const { asExtension } = require('../../dist-electron/extension-host/owner.js');
  const first = { descriptor: descriptorFor('healthy'), status: 'inactive' };
  const next = { descriptor: descriptorFor('healthy', { id: 'forge-tests.other' }), status: 'inactive' };
  const entries = new ExtensionDirectory(new OwnedEvents(), async id => {
    if (id === next.descriptor.id) return asExtension(id, () => entries.get(first.descriptor.id).activate());
    first.status = 'active';
    first.exports = { ready: true };
  });
  entries.reset([first, next]);
  const api = entries.api(first.descriptor.id);
  const item = api.getExtension('FORGE-TESTS.HEALTHY');
  assert.equal(item, api.all[0]);
  assert.equal(api.getExtension('unavailable.extension'), undefined);
  assert.equal(item.isActive, false);
  await assert.rejects(asExtension(first.descriptor.id, () => api.all[1].activate()), /Ciclo/);
  assert.deepEqual(await item.activate(), { ready: true });
  assert.equal(item.isActive, true);
  assert.equal(item.exports, first.exports);
  let changed = 0;
  api.onDidChange(() => changed++);
  entries.reset([]);
  assert.equal(changed, 1);
  assert.deepEqual(api.all, []);
  await assert.rejects(item.activate(), /disponible/);
});

test('un rechazo se atribuye sin divulgar texto privado y los fallos ajenos siguen al supervisor', () => {
  const { reportRejection } = require('../../dist-electron/extension-host/rejections.js');
  const { asExtension } = require('../../dist-electron/extension-host/owner.js');
  const logs = [];
  const log = (...args) => logs.push(args);
  assert.equal(reportRejection(new Error('host'), log), false);
  assert.equal(asExtension('one.test', () => reportRejection(new Error('PRIVATE'), log)), true);
  assert.equal(logs[0][2], 'one.test');
  assert.doesNotMatch(JSON.stringify(logs), /PRIVATE/);
});

test('una respuesta de error tardía conserva el propietario sin copiar el mensaje RPC', async () => {
  const { hostMessages } = require('../../dist-electron/extension-host/host-messages.js');
  const { reportRejection } = require('../../dist-electron/extension-host/rejections.js');
  let sent;
  const bus = hostMessages({ notify: envelope => { sent = envelope; } }, () => 2);
  const request = bus.hostRequest('window.ui', {}, 'sample.test');
  bus.settle({ ...sent, kind: 'error', payload: { code: 'INVALID_PAYLOAD', message: 'PRIVATE' } });
  const errors = [];
  const error = await request.catch(e => e);
  assert.equal(reportRejection(error, (...args) => errors.push(args)), true);
  assert.equal(errors[0][2], 'sample.test');
  assert.doesNotMatch(JSON.stringify(errors), /PRIVATE/);
});

test('trusted workbench commands are reserved, bound to an active extension and drop arguments', async t => {
  const asked = [];
  const { runtime } = createRuntime({ trusted: true, request: async (...args) => { asked.push(args); return true; } });
  runtime.setExtensions([descriptorFor('commanding')]);
  t.after(() => runtime.deactivateAll());
  await runtime.activate('forge-tests.commanding');
  const api = require('node:module')._load('vscode', { filename: path.join(FIXTURES, 'commanding', 'out', 'extension.js') }, false);
  const command = 'workbench.action.lockEditorGroup';
  assert.ok((await api.commands.getCommands()).includes(command));
  assert.throws(() => api.commands.registerCommand(command, () => false), /reservado/);
  await api.commands.executeCommand(command, { path: 'do not relay', owner: 'other' });
  assert.deepEqual(asked, [['editors.command', { command }, 'forge-tests.commanding']]);
  await runtime.deactivate('forge-tests.commanding');
  await assert.rejects(api.commands.executeCommand(command), { code: 'CANCELLED' });
  assert.equal(asked.length, 1);
});
