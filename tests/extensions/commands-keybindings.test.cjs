const assert = require('node:assert/strict');
const test = require('node:test');

const { VscodeManifestReader } = require(
  '../../dist-electron/extensions/infrastructure/vscode-manifest-reader.js'
);
const { decodeInstalledExtensionRecord } = require(
  '../../dist-electron/extensions/infrastructure/json-extension-registry.js'
);
// Renderer modules, imported unbundled via Node's TS type stripping.
const { parseWhenClause } = require('../../src/extensions/whenClause.ts');
const { ContextKeyService } = require('../../src/extensions/contextKeys.ts');
const {
  ExtensionCommandService,
  KeybindingService,
  parseChord,
  parseSequence,
  chordForPlatform,
  formatChord,
  summarizeCommands,
} = require('../../src/extensions/commands.ts');

// ── Manifest normalization ──────────────────────────────────────────────

function readManifest(contributes) {
  return new VscodeManifestReader().read(JSON.stringify({
    name: 'cmd',
    publisher: 'forge-tests',
    version: '1.0.0',
    engines: { vscode: '*' },
    contributes,
  }));
}

test('reader normalizes commands: titles, nls objects, duplicates, enablement', () => {
  const manifest = readManifest({
    commands: [
      { command: 'demo.hello', title: 'Say Hello', category: 'Demo' },
      { command: 'demo.nls', title: { value: 'Localized' } },
      { command: 'demo.bare' }, // no title: falls back to the id
      { command: 'demo.hello', title: 'Duplicate' }, // first wins
      { command: '   ' }, // blank id: dropped
      { command: 'demo.gated', title: 'Gated', enablement: 'workspaceOpen' },
    ],
  });

  assert.deepEqual(manifest.commands.map((c) => c.command), [
    'demo.hello', 'demo.nls', 'demo.bare', 'demo.gated',
  ]);
  const byId = Object.fromEntries(manifest.commands.map((c) => [c.command, c]));
  assert.equal(byId['demo.hello'].title, 'Say Hello');
  assert.equal(byId['demo.hello'].category, 'Demo');
  assert.equal(byId['demo.nls'].title, 'Localized');
  assert.equal(byId['demo.bare'].title, 'demo.bare');
  assert.equal(byId['demo.bare'].category, null);
  assert.equal(byId['demo.gated'].enablement, 'workspaceOpen');
});

test('reader normalizes keybindings: single object, removals, platform chords', () => {
  const arrayForm = readManifest({
    keybindings: [
      { command: 'demo.hello', key: 'ctrl+f1', mac: 'cmd+f1', when: 'editorIsOpen' },
      { command: '-workbench.action.something', key: 'ctrl+k' }, // removal: skipped
      { command: 'demo.nokey' }, // missing key: skipped
      { key: 'ctrl+x' }, // missing command: skipped
    ],
  });
  assert.equal(arrayForm.keybindings.length, 1);
  assert.deepEqual(arrayForm.keybindings[0], {
    command: 'demo.hello',
    key: 'ctrl+f1',
    mac: 'cmd+f1',
    linux: null,
    win: null,
    when: 'editorIsOpen',
  });

  const objectForm = readManifest({
    keybindings: { command: 'demo.solo', key: 'alt+z' },
  });
  assert.equal(objectForm.keybindings.length, 1);
  assert.equal(objectForm.keybindings[0].command, 'demo.solo');
});

test('registry decoder round-trips commands/keybindings and tolerates legacy records', () => {
  const manifest = readManifest({
    commands: [{ command: 'demo.hello', title: 'Say Hello' }],
    keybindings: [{ command: 'demo.hello', key: 'ctrl+f1' }],
  });
  const record = { ...manifest, dir: '/tmp/somewhere', enabled: true };
  const decoded = decodeInstalledExtensionRecord(record.id, JSON.parse(JSON.stringify(record)));
  assert.deepEqual(decoded.commands, manifest.commands);
  assert.deepEqual(decoded.keybindings, manifest.keybindings);

  const legacy = decodeInstalledExtensionRecord('a.b', { dir: '/tmp/x' });
  assert.deepEqual(legacy.commands, []);
  assert.deepEqual(legacy.keybindings, []);
});

// ── When-clause parser ──────────────────────────────────────────────────

function evaluate(expression, context) {
  const clause = parseWhenClause(expression);
  assert.notEqual(clause, null, `expected "${expression}" to parse`);
  return clause.evaluate((key) => context[key]);
}

test('when-clauses: keys, negation, precedence, parentheses', () => {
  assert.equal(evaluate('editorIsOpen', { editorIsOpen: true }), true);
  assert.equal(evaluate('editorIsOpen', {}), false, 'unknown keys are falsy');
  assert.equal(evaluate('!editorIsOpen', {}), true);

  // ! > == > && > ||
  assert.equal(evaluate('a && b || c', { a: false, c: true }), true);
  assert.equal(evaluate('a && (b || c)', { a: false, c: true }), false);
  assert.equal(evaluate('!a && b', { a: false, b: true }), true);

  assert.equal(
    evaluate("editorLangId == 'python' && workspaceOpen", {
      editorLangId: 'python',
      workspaceOpen: true,
    }),
    true,
  );
});

test('when-clauses: equality is tolerant across strings, numbers and booleans', () => {
  assert.equal(evaluate("mode == 'fast'", { mode: 'fast' }), true);
  assert.equal(evaluate('mode != "fast"', { mode: 'safe' }), true);
  assert.equal(evaluate('count == 3', { count: 3 }), true);
  assert.equal(evaluate("count == '3'", { count: 3 }), true, 'string form matches');
  assert.equal(evaluate('flag == true', { flag: true }), true);
  assert.equal(evaluate('missing == false', {}), false, 'unset keys equal nothing');
});

test('malformed when-clauses parse to null instead of throwing', () => {
  for (const expression of ['a &&', '(a', "x == 'unterminated", 'a ~ b', '']) {
    assert.equal(parseWhenClause(expression), null, `"${expression}" should not parse`);
  }
});

test('ContextKeyService: match caching, change notification, malformed warning', () => {
  const warnings = [];
  const service = new ContextKeyService((message) => warnings.push(message));

  assert.equal(service.match(null), true, 'null clause always matches');
  assert.equal(service.match('workspaceOpen'), false);
  service.set('workspaceOpen', true);
  assert.equal(service.match('workspaceOpen'), true);

  let notifications = 0;
  const unsubscribe = service.onDidChange(() => { notifications += 1; });
  service.set('workspaceOpen', true); // unchanged: no notification
  service.set('workspaceOpen', false);
  service.set('workspaceOpen', undefined); // delete
  service.set('workspaceOpen', undefined); // already gone: no notification
  assert.equal(notifications, 2);
  unsubscribe();
  service.set('workspaceOpen', 1);
  assert.equal(notifications, 2);

  service.match('a &&');
  service.match('a &&'); // cached: warns only once
  assert.equal(warnings.filter((w) => w.includes('malformed')).length, 1);
});

// ── Command service ─────────────────────────────────────────────────────

test('commands without a handler warn and report false; handlers run and can fail', () => {
  const warnings = [];
  const service = new ExtensionCommandService((message) => warnings.push(message));

  assert.equal(service.execute('demo.none'), false);
  assert.match(warnings[0], /demo\.none/);

  const calls = [];
  const registration = service.registerHandler('demo.hello', (...args) => calls.push(args));
  assert.equal(service.execute('demo.hello', 1, 'two'), true);
  assert.deepEqual(calls, [[1, 'two']]);

  registration.dispose();
  assert.equal(service.hasHandler('demo.hello'), false);

  // A handler that throws still *took* the command: the keystroke is
  // consumed, exactly as in VS Code, and the failure is reported.
  service.registerHandler('demo.boom', () => { throw new Error('kaputt'); });
  assert.equal(service.execute('demo.boom'), true);
  assert.match(warnings.at(-1), /kaputt/);
});

test('a command the Extension Host owns is dispatched to it', async () => {
  const warnings = [];
  const sent = [];
  const service = new ExtensionCommandService({
    warn: (message) => warnings.push(message),
    hasRemote: (command) => command === 'ext.remote',
    executeRemote: (command, args) => {
      sent.push([command, args]);
      return Promise.resolve('done');
    },
  });

  assert.equal(service.hasHandler('ext.remote'), true, 'a host command counts as runnable');
  assert.equal(service.execute('ext.remote', 'a'), true);
  assert.deepEqual(sent, [['ext.remote', ['a']]]);
  assert.deepEqual(warnings, []);

  assert.equal(await service.executeAndWait('ext.remote'), true);
  assert.equal(await service.executeAndWait('ext.unknown'), false, 'unknown resolves false');
});

test('a local handler shadows the host, and a host failure is reported not thrown', async () => {
  const warnings = [];
  const local = [];
  const service = new ExtensionCommandService({
    warn: (message) => warnings.push(message),
    hasRemote: () => true,
    executeRemote: () => Promise.reject(new Error('la extensión reventó')),
  });
  service.registerHandler('shared.id', () => local.push('local'));

  assert.equal(service.execute('shared.id'), true);
  assert.deepEqual(local, ['local'], 'an extension cannot shadow a workbench command');

  assert.equal(service.execute('host.only'), true, 'the trigger is consumed');
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(warnings.at(-1), /la extensión reventó/);
});

// ── Keybinding service ──────────────────────────────────────────────────

const stroke = (key, mods = {}) => ({
  key,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...mods,
});

test('chord parsing: modifiers, named keys, unsupported shapes', () => {
  assert.deepEqual(parseChord('ctrl+shift+p'), {
    ctrl: true, shift: true, alt: false, meta: false, key: 'p',
  });
  assert.deepEqual(parseChord('cmd+Up'), {
    ctrl: false, shift: false, alt: false, meta: true, key: 'arrowup',
  });
  assert.equal(parseChord('ctrl+k ctrl+s'), null, 'single stroke parser only');
  assert.equal(parseChord('ctrl+'), null);
  assert.equal(parseChord('ctrl+a+b'), null, 'two non-modifier parts');
});

test('platform chord selection falls back to the default key', () => {
  const binding = { command: 'x', key: 'ctrl+f1', mac: 'cmd+f1', linux: null, win: null, when: null };
  assert.equal(chordForPlatform(binding, 'mac'), 'cmd+f1');
  assert.equal(chordForPlatform(binding, 'linux'), 'ctrl+f1');
  assert.equal(chordForPlatform(binding, 'win'), 'ctrl+f1');
});

function createKeybindingHarness(context = {}) {
  const contextService = new ContextKeyService(() => {});
  for (const [key, value] of Object.entries(context)) contextService.set(key, value);
  const executed = [];
  const handlers = new Set();
  const warnings = [];
  const service = new KeybindingService({
    matchWhen: (expression) => contextService.match(expression),
    execute: (command) => {
      executed.push(command);
      return handlers.has(command);
    },
    platform: 'linux',
    warn: (message) => warnings.push(message),
  });
  return { service, contextService, executed, handlers, warnings };
}

test('dispatch: chord + when gating, handler required to consume, dispose cleans up', () => {
  const h = createKeybindingHarness({ editorIsOpen: true });
  h.handlers.add('demo.hello');

  const registration = h.service.register({
    command: 'demo.hello', key: 'ctrl+f1', mac: null, linux: null, win: null,
    when: 'editorIsOpen',
  });
  h.service.register({
    command: 'demo.unhandled', key: 'ctrl+f2', mac: null, linux: null, win: null, when: null,
  });

  assert.equal(h.service.dispatch(stroke('f1', { ctrlKey: true })), true);
  assert.deepEqual(h.executed, ['demo.hello']);
  assert.equal(
    h.service.dispatch(stroke('f1', { ctrlKey: true, shiftKey: true })),
    false,
    'extra modifiers do not match',
  );

  // A binding whose command has no handler must not consume the stroke.
  assert.equal(h.service.dispatch(stroke('f2', { ctrlKey: true })), false);
  assert.deepEqual(h.executed, ['demo.hello', 'demo.unhandled']);

  // When-clause turning false stops dispatch entirely.
  h.contextService.set('editorIsOpen', false);
  assert.equal(h.service.dispatch(stroke('f1', { ctrlKey: true })), false);
  assert.equal(h.executed.length, 2);

  h.contextService.set('editorIsOpen', true);
  registration.dispose();
  assert.equal(h.service.dispatch(stroke('f1', { ctrlKey: true })), false);
  assert.equal(h.executed.length, 2, 'disposed bindings never dispatch');
});

test('the most recently registered matching binding wins', () => {
  const h = createKeybindingHarness();
  h.handlers.add('first');
  h.handlers.add('second');
  h.service.register({ command: 'first', key: 'ctrl+f9', mac: null, linux: null, win: null, when: null });
  h.service.register({ command: 'second', key: 'ctrl+f9', mac: null, linux: null, win: null, when: null });

  assert.equal(h.service.dispatch(stroke('f9', { ctrlKey: true })), true);
  assert.deepEqual(h.executed, ['second']);
});

test('unsupported chords warn and register nothing', () => {
  const h = createKeybindingHarness();
  const registration = h.service.register({
    command: 'demo.chord', key: 'ctrl+k ctrl+', mac: null, linux: null, win: null, when: null,
  });
  assert.equal(h.warnings.length, 1);
  registration.dispose(); // inert disposable must not throw
  assert.equal(h.service.dispatch(stroke('k', { ctrlKey: true })), false);
});

// ── Detail-view summaries ───────────────────────────────────────────────

test('chords render with the platform’s own notation', () => {
  assert.equal(formatChord('ctrl+shift+p', 'linux'), 'Ctrl+Shift+P');
  assert.equal(formatChord('ctrl+shift+p', 'win'), 'Ctrl+Shift+P');
  assert.equal(formatChord('cmd+shift+p', 'mac'), '⇧⌘P');
  assert.equal(formatChord('meta+k', 'win'), 'Win+K');
  assert.equal(formatChord('alt+f12', 'linux'), 'Alt+F12');
  assert.equal(formatChord('ctrl+up', 'linux'), 'Ctrl+Up');
  assert.equal(formatChord('shift+space', 'linux'), 'Shift+Space');
  assert.equal(formatChord('ctrl+k ctrl+s', 'linux'), 'Ctrl+K Ctrl+S');
  assert.equal(formatChord('cmd+k cmd+s', 'mac'), '⌘K ⌘S');
});

test('summarizeCommands pairs commands with their platform shortcut', () => {
  const summaries = summarizeCommands(
    {
      commands: [
        { command: 'demo.run', title: 'Run', category: 'Demo', enablement: 'workspaceOpen' },
        { command: 'demo.idle', title: 'Idle', category: null, enablement: null },
      ],
      keybindings: [
        { command: 'demo.run', key: 'ctrl+alt+r', mac: 'cmd+alt+r', linux: null, win: null, when: 'editorIsOpen' },
      ],
    },
    'mac',
  );

  assert.deepEqual(summaries.map((s) => s.title), ['Demo: Run', 'Idle']);
  assert.equal(summaries[0].enablement, 'workspaceOpen');
  assert.deepEqual(summaries[0].keybindings, [
    { label: '⌥⌘R', chord: 'cmd+alt+r', when: 'editorIsOpen' },
  ]);
  assert.deepEqual(summaries[1].keybindings, []);
});

test('a binding for an undeclared command is still listed', () => {
  const summaries = summarizeCommands(
    {
      commands: [],
      keybindings: [
        { command: 'workbench.action.files.save', key: 'ctrl+s', mac: null, linux: null, win: null, when: null },
      ],
    },
    'linux',
  );

  // No title to resolve: the id stands in, as it does in the menus.
  assert.deepEqual(summaries, [
    {
      command: 'workbench.action.files.save',
      title: 'workbench.action.files.save',
      enablement: null,
      keybindings: [{ label: 'Ctrl+S', chord: 'ctrl+s', when: null }],
    },
  ]);
});

test('several bindings for one command are all reported', () => {
  const [summary] = summarizeCommands(
    {
      commands: [{ command: 'demo.run', title: 'Run', category: null, enablement: null }],
      keybindings: [
        { command: 'demo.run', key: 'ctrl+f5', mac: null, linux: null, win: null, when: null },
        { command: 'demo.run', key: 'ctrl+k ctrl+r', mac: null, linux: null, win: null, when: null },
      ],
    },
    'linux',
  );

  assert.deepEqual(summary.keybindings.map((b) => b.label), ['Ctrl+F5', 'Ctrl+K Ctrl+R']);
});

test('when equality treats unquoted identifiers as literals, including view and item IDs', () => {
  assert.equal(evaluate('view == forge.checks && viewItem === task', { view: 'forge.checks', viewItem: 'task' }), true);
  assert.equal(evaluate('resourceLangId == javascript', {}), false);
  assert.equal(evaluate('id !== disabled', { id: 'disabled', disabled: 'other' }), false);
  assert.equal(evaluate('a == b', { a: 'same', b: 'same' }), false);
});

test('when evaluates numerical comparisons and membership on array or map keys', () => {
  const ctx = { count: '2', ext: '.js', names: ['.js', '.css'], object: { '.js': false } };
  assert.equal(evaluate('count >= 2 && count < 3 && count > 0 && count <= 2', ctx), true);
  assert.equal(evaluate('ext in names && ext in object', ctx), true);
  assert.equal(evaluate('ext not in names || count > 8', ctx), false);
  assert.equal(evaluate('ext in object', { ...ctx, ext: 'toString' }), false);
  assert.equal(evaluate("a == 'unsafe'", { a: { toString: false } }), false);
  for (const expr of ['n <= true', 'a not key', 'key in', '!'.repeat(600) + 'x']) {
    assert.equal(parseWhenClause(expr), null);
  }
});

test('context snapshots remove old keys and cannot shadow built-in or transient values', () => {
  const context = new ContextKeyService();
  let changes = 0;
  context.onDidChange(() => changes++);
  context.set('workspaceOpen', false);
  context.replaceExtensions([['workspaceOpen', true], ['task.active', true], ['view', 'other']]);
  assert.equal(context.match('workspaceOpen'), false);
  assert.equal(context.match('task.active && view == app', { view: 'app' }), true);
  context.replaceExtensions([['workspaceOpen', true], ['task.active', true], ['view', 'other']]);
  assert.equal(changes, 2);
  context.replaceExtensions([]);
  assert.equal(context.match('task.active'), false);
  assert.equal(changes, 3);
});

test('two-stroke shortcuts respect available commands, when changes, cancellation and disposal', () => {
  const executed = [];
  let visible = true;
  const service = new KeybindingService({
    available: command => command !== 'missing',
    matchWhen: value => value === null || visible,
    execute: command => { executed.push(command); return true; }, platform: 'linux',
  });
  const ctrl = key => stroke(key, { ctrlKey: true });
  const reg = (command, key, when = null) => service.register({ command, key, when });
  assert.equal(parseSequence('a b'), null);
  assert.equal(parseSequence('ctrl+k ctrl+r ctrl+o'), null);
  reg('missing', 'ctrl+x ctrl+s');
  assert.equal(service.dispatch(ctrl('x')), false);
  reg('first', 'ctrl+k ctrl+s', 'editor');
  reg('second', 'ctrl+k ctrl+t', 'editor');
  const latest = reg('latest', 'ctrl+k ctrl+t', 'editor');
  assert.ok(service.dispatch(ctrl('k')));
  assert.equal(service.prefix(), 'Ctrl+K');
  assert.equal(service.dispatch(stroke('Control')), false);
  assert.equal(service.dispatch(ctrl('t')), true);
  assert.deepEqual(executed, ['latest']);
  assert.ok(service.dispatch(ctrl('k')));
  latest.dispose();
  assert.equal(service.prefix(), '');
  assert.equal(service.dispatch(ctrl('t')), false);
  assert.ok(service.dispatch(ctrl('k')));
  visible = false;
  assert.equal(service.dispatch(ctrl('s')), false);
  assert.equal(service.dispatch(ctrl('k')), false);
  visible = true;
  assert.ok(service.dispatch(ctrl('k')));
  assert.equal(service.dispatch(stroke('Escape')), true);
  assert.equal(service.prefix(), '');
  assert.ok(service.dispatch(ctrl('k')));
  assert.equal(service.dispatch(stroke('j')), false);
  assert.equal(service.dispatch({ ...ctrl('k'), isComposing: true }), false);
  assert.deepEqual(executed, ['latest']);
});

test('the chord prompt expires and does not take the next ordinary keystroke', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = createKeybindingHarness();
  h.service.register({ key: 'ctrl+k ctrl+s', command: 'demo', when: null });
  assert.ok(h.service.dispatch(stroke('k', { ctrlKey: true })));
  t.mock.timers.tick(3001);
  assert.equal(h.service.prefix(), '');
  assert.equal(h.service.dispatch(stroke('s', { ctrlKey: true })), false);
  assert.deepEqual(h.executed, []);
});
