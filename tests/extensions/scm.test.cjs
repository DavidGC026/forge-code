'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Uri } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { currentExtension } = require('../../dist-electron/extension-host/owner.js');
const { HostScm } = require('../../dist-electron/extension-host/scm.js');
const { ScmService } = require('../../dist-electron/extensions/application/scm-service.js');
const { SCM_LIMITS } = require('../../dist-electron/extensions/domain/scm.js');
const owner = 'sample.drafts';
const root = Uri.file('/sample');
const file = name => Uri.joinPath(root, name);
const turn = () => new Promise(resolve => setImmediate(resolve));
const records = [{ id: owner, menus: [
  { menu: 'scm/title', command: 'all' },
  { menu: 'scm/resourceGroup/context', command: 'group' },
  { menu: 'scm/resourceState/context', command: 'one' },
] }];

function setup(t) {
  const runs = [], paths = [];
  const state = { trusted: true, size: 30, binary: false };
  const host = new HostScm({
    send: async (who, method, update) => service.update(who, update),
    execute: async (command, args) => runs.push({ owner: currentExtension(), command, args }),
    owns: (who, command) => who === owner && command !== 'foreign', warn: assert.fail,
  });
  const service = new ScmService({
    send: async (who, event) => host.accept(who, event),
    trusted: () => state.trusted, changed: () => {},
    authorise: async (who, path) => {
      paths.push([who, path]);
      if (path === '/other') throw Error('not allowed');
      return path;
    },
    fs: {
      stat: async () => ({ type: 1, size: state.size }),
      readFile: async path => state.binary ? Buffer.alloc(1) : Buffer.from(path),
    },
  });
  service.begin(records);
  const scm = host.api(owner);
  const source = scm.createSourceControl('drafts', 'Borradores', root);
  const group = source.createResourceGroup('new', 'Nuevos');
  const resource = { resourceUri: file('dir/nota.md'), contextValue: 'note' };
  group.resourceStates = [resource];
  const snapshot = () => service.snapshot().sources[0];
  const request = (action, at = snapshot()) => service.request({ key: at.key, revision: at.revision, ...action });
  t.after(() => host.release());
  return { service, host, state, scm, source, snapshot, group, resource, paths, runs, request };
}

test('SCM isolates input by owner, preserves changes and runs commands with the original arguments', async t => {
  const { source, scm, host, snapshot, request, runs } = setup(t);
  source.commitTemplate = 'Template';
  source.acceptInputCommand = { title: 'Guardar', command: 'save', arguments: [source] };
  source.statusBarCommands = [{ title: 'Borrar', command: 'foreign' }];
  await turn();
  assert.equal(snapshot().input.value, 'Template');
  assert.equal(scm.inputBox, source.inputBox);
  assert.equal(host.api('other').inputBox, undefined);
  const stamp = snapshot().input.stamp;
  assert.deepEqual(await request({ action: 'edit', value: 'Hola', stamp }), { ok: true });
  source.commitTemplate = 'Do not replace';
  assert.equal(source.inputBox.value, 'Hola');
  assert.deepEqual(await request({ action: 'accept', value: 'Hola!', stamp }), { ok: true });
  assert.equal(scm.inputBox.value, 'Hola!');
  assert.equal(runs[0].owner, owner);
  assert.equal(runs[0].args[0], source);
  assert.equal(await request({ action: 'button', index: 0 }), null);
  source.inputBox.value = '';
  await turn();
  assert.equal(await request({ action: 'edit', value: 'late', stamp }), null);
  source.inputBox.enabled = false;
  await turn();
  assert.equal(await request({ action: 'accept', stamp: snapshot().input.stamp, value: 'disabled' }), null);
  assert.equal(source.inputBox.value, '');
  assert.equal(runs.length, 1);
});

test('SCM menus must be contributed at the clicked level and receive their original objects', async t => {
  const { source, group, resource, runs, request } = setup(t);
  await turn();
  for (const [command, args, target] of [
    ['all', {}, source], ['group', { group: 0 }, group], ['one', { group: 0, file: 0 }, resource],
  ]) {
    assert.ok(await request({ action: 'menu', command, ...args }));
    assert.equal(runs.at(-1).args[0], target);
  }
  for (const args of [{ command: 'all', group: 0 }, { command: 'one', file: 0 },
    { command: 'missing' }, { command: 'group', group: -1 }])
    assert.equal(await request({ action: 'menu', ...args }), null);
  assert.equal(runs.length, 3);
});

test('SCM uses opaque indices, checks both paths and limits text comparisons', async t => {
  const { paths, source, state, request, snapshot } = setup(t);
  const open = { action: 'open', group: 0, file: 0, path: '/other' };
  const compare = { ...open, action: 'compare' };
  const path = file('dir/nota.md').fsPath;
  const original = file('base.md').fsPath;
  source.quickDiffProvider = { provideOriginalResource: () => file('base.md') };
  await turn();
  const view = snapshot().groups[0].files[0];
  assert.equal(view.label, 'nota.md');
  assert.equal(view.directory, 'dir');
  assert.deepEqual(await request(open), { ok: true, path });
  assert.deepEqual(await request(compare), { ok: true, path, modified: path, original });
  assert.deepEqual(paths, [[owner, path], [owner, path], [owner, original]]);
  state.size = SCM_LIMITS.bytes + 1;
  assert.equal(await request(compare), null);
  state.size = 1;
  state.binary = true;
  assert.equal(await request(compare), null);
  source.quickDiffProvider = { provideOriginalResource: () => Uri.file('/other') };
  await turn();
  state.binary = false;
  assert.equal(await request(compare), null);
});

test('SCM rejects stale resources, restricted workspaces and previous generations', async t => {
  const { service, host, source, group, resource, state, runs, request, snapshot } = setup(t);
  await turn();
  const previous = snapshot();
  const open = { action: 'open', group: 0, file: 0 };
  const args = { private: true };
  group.resourceStates = [{ ...resource, command: { command: 'mark', arguments: [args] } }];
  assert.equal(await request(open, previous), null);
  await turn();
  assert.equal(await request(open, previous), null);
  assert.equal(JSON.stringify(snapshot()).includes('private'), false);
  state.trusted = false;
  assert.equal(await request(open), null);
  state.trusted = true;
  assert.equal(await host.accept('other', { ...open, revision: snapshot().revision, provider: 1 }), false);
  assert.ok(await request(open));
  assert.equal(runs[0].args[0], args);
  const latest = snapshot();
  service.begin(records);
  assert.equal(await request(open, latest), null);
  assert.equal(service.update('other', { provider: 1, data: latest }), false);
  source.count = 1;
  await turn();
  assert.notEqual(snapshot().key, latest.key);
  host.release(owner);
  assert.equal(snapshot(), undefined);
  assert.equal(runs.length, 1);
});

test('SCM hides empty groups, truncates large change sets and cancels a diff while disposing', async t => {
  const { source, group, resource, request, snapshot } = setup(t);
  const empty = source.createResourceGroup('empty', 'Vacío');
  empty.hideWhenEmpty = true;
  group.resourceStates = Array(SCM_LIMITS.files + 1).fill(resource);
  let cancelled = false;
  source.quickDiffProvider = {
    provideOriginalResource(_, token) {
      return new Promise(resolve => token.onCancellationRequested(() => { cancelled = true; resolve(file('old')); }));
    },
  };
  await turn();
  assert.equal(snapshot().groups.length, 1);
  assert.equal(snapshot().groups[0].files.length, SCM_LIMITS.files);
  assert.equal(snapshot().limited, true);
  const pending = request({ action: 'compare', group: 0, file: 0 });
  source.dispose();
  assert.equal(await pending, null);
  assert.equal(cancelled, true);
  assert.equal(snapshot(), undefined);
});
