'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { TreeRows } = require('../../src/extensions/treeRows.ts');

const tick = () => new Promise(resolve => setImmediate(resolve));
const root = { label: 'Grupo', state: 1, id: 'stable-root', handle: 1 };
const leaf = { label: 'Tipo', state: 0, id: 'stable-child', handle: 2, command: true };

test('tree model restores expanded branches and keyboard focus after a revision with new handles', async () => {
  const choices = new Map();
  const calls = [];
  const send = async (view, event) => {
    calls.push(event);
    if (event.action !== 'children') return true;
    const item = event.parent ? leaf : root;
    return { nodes: [{ ...item, handle: item.handle + 10 * view.revision }] };
  };
  const model = new TreeRows({ revision: 0 }, send, choices);
  model.start();
  await tick();
  assert.equal(model.snapshot().rows.length, 1);
  model.toggle(model.snapshot().active);
  await tick();
  await model.run(model.snapshot().rows[1]);
  const path = model.snapshot().active.path;
  assert.deepEqual(calls.slice(-2), [{ action: 'select', selection: [2] }, { action: 'run', handle: 2 }]);
  model.dispose();
  const next = new TreeRows({ revision: 1 }, send, choices);
  next.start(path);
  await tick();
  assert.equal(next.snapshot().active.handle, 12);
  next.collapseAll();
  assert.equal(next.snapshot().active.handle, 11);
  assert.equal(next.snapshot().rows.length, 1);
  next.dispose();
});

test('tree model ignores late replies after closing a view and limits parallel reads', async () => {
  const release = [];
  const model = new TreeRows({}, async (_, event) => {
    if (!event.parent) {
      return { nodes: Array.from({ length: 64 }, (_, i) => ({ label: 'Item', state: 2, handle: i + 1 })) };
    }
    return new Promise(resolve => release.push(resolve));
  }, new Map());
  model.start();
  await tick();
  assert.equal(release.length, 8);
  const before = model.snapshot();
  model.dispose();
  for (const resolve of release) resolve({ nodes: [leaf] });
  await tick();
  assert.equal(model.snapshot(), before);
  assert.equal(release.length, 8);
});

test('selection can include multiple rows and a failed checkbox action leaves its value intact', async () => {
  const model = new TreeRows({ multi: true }, async (_, event) => {
    if (event.action === 'children') return { nodes: [{ ...root, checked: true }, leaf] };
    return event.action !== 'check';
  }, new Map());
  model.start();
  await tick();
  const [one, two] = model.snapshot().rows;
  await model.check(one);
  assert.equal(one.checked, true);
  model.select(one);
  model.select(two, true);
  assert.deepEqual(model.snapshot().selected, [1, 2]);
  model.select(one, true);
  assert.deepEqual(model.snapshot().selected, [2]);
  model.dispose();
});

test('reveal loads closed branches, selects the requested row and never runs its command', async () => {
  const calls = [];
  const target = { key: 2, revision: 1, path: [1, 2], focus: true, expand: 0, select: true };
  const model = new TreeRows(target, async (_view, action) => {
    calls.push(action.action);
    if (action.action === 'children') return { nodes: [action.parent ? { ...leaf, checked: false } : root] };
    return true;
  }, new Map());
  model.start();
  const signal = new AbortController().signal;
  assert.equal(await model.reveal(target, signal), true);
  assert.equal(model.snapshot().active.label, 'Tipo');
  assert.deepEqual(model.snapshot().selected, [2]);
  assert.deepEqual(calls, ['children', 'expand', 'children', 'select']);
  model.collapseAll();
  model.syncChecks([[2, true]]);
  assert.equal(await model.reveal({ ...target, select: false }, signal), true);
  assert.equal(model.snapshot().active.checked, true);
  assert.equal(await model.reveal({ ...target, revision: 2 }, signal), false);
  assert.equal(await model.reveal({ ...target, path: [2] }, signal), false);
  model.dispose();
});

test('cancelling the request or disposing the tree releases a queued reveal', async () => {
  for (const abort of [true, false]) {
    const target = { key: 2, revision: 3, path: [1] };
    const model = new TreeRows(target, () => new Promise(() => {}), new Map());
    model.start();
    const controller = new AbortController();
    const pending = model.reveal(target, controller.signal);
    if (abort) controller.abort(); else model.dispose();
    assert.equal(await pending, false);
    model.dispose();
  }
});
