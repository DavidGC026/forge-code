'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { ProfileBreakpoints } = require('../../dist-electron/extensions/infrastructure/profile-breakpoints.js');
const { DebugService } = require('../../dist-electron/extensions/application/debug-service.js');
const { DebugPoints } = require('../../dist-electron/extensions/application/debug-points.js');

function setup(t) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-debug-points-'));
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }));
  const root = path.join(profile, 'sample');
  const filename = path.join(profile, 'debug-breakpoints.json');
  fs.mkdirSync(root);
  const point = { path: path.join(root, 'example.js'), line: 2 };
  fs.writeFileSync(point.path, 'first\nsecond');
  const store = new ProfileBreakpoints(() => filename);
  const options = { trusted: () => true, workspace: () => root, store,
    realpath: file => fs.promises.realpath(file), file: async file => (await fs.promises.stat(file)).isFile(),
    changed() {}, send: async () => true };
  const open = (overrides = {}) => {
    const marks = new DebugPoints({ ...options, ...overrides }, async () => {});
    const close = marks.listen();
    t.after(close);
    marks.begin(true);
    return { marks, close };
  };
  return { profile, root, filename, point, store, options, open };
}

test('profile storage restores only relative file and line, with independent roots and profiles', async t => {
  const { root, filename, point, store, open } = setup(t);
  const { marks } = open();
  assert.equal(await marks.mark({ ...point, verified: true, data: 'ignore' }), true);
  const bytes = fs.readFileSync(filename, 'utf8');
  assert.ok(!bytes.includes('sample'));
  assert.deepEqual(Object.values(JSON.parse(bytes)), [[{ file: 'example.js', line: 2 }]]);
  assert.deepEqual(store.load(path.join(root, 'other')), []);
  assert.deepEqual(new ProfileBreakpoints(() => filename + '.other').load(root), []);
  const next = open({ store: new ProfileBreakpoints(() => filename) }).marks;
  await next.ready;
  assert.deepEqual(next.values, [point]);
  assert.equal(await next.mark(point), true);
  assert.deepEqual(store.load(root), []);
});

test('windows merge concurrent marks and stop observing after disposal', async t => {
  const { open, point, store, root } = setup(t);
  const first = open();
  const second = open();
  const other = { ...point, line: 1 };
  await Promise.all([first.marks.mark(point), second.marks.mark(other)]);
  await Promise.all([first.marks.ready, second.marks.ready]);
  assert.deepEqual(first.marks.values, second.marks.values);
  assert.deepEqual(first.marks.values.map(p => p.line).sort(), [1, 2]);
  second.close();
  await first.marks.mark();
  assert.deepEqual(first.marks.values, []);
  assert.deepEqual(store.load(root), []);
  assert.equal(second.marks.values.length, 2);
});

test('restore skips removed files, malformed entries, duplicates and escaping links', async t => {
  const { open, store, root, point, filename, profile } = setup(t);
  const other = path.join(profile, 'other.js');
  fs.writeFileSync(other, 'outside');
  if (process.platform !== 'win32') fs.symlinkSync(other, path.join(root, 'link.js'));
  store.change(root, {}, point);
  const profileData = JSON.parse(fs.readFileSync(filename, 'utf8'));
  const [items] = Object.values(profileData);
  items.push({ file: 'link.js', line: 1 }, { file: '../other.js', line: 1 }, { file: point.path, line: 1 },
    { file: './example.js', line: 2 }, { file: 'example.js', line: 0 }, { file: 'lost', line: 1 }, null);
  fs.writeFileSync(filename, JSON.stringify(profileData));
  const { marks } = open();
  await marks.ready;
  assert.deepEqual(marks.values, [point]);
  for (const row of [{ ...point, line: -1 }, { path: other, line: 1 }, { path: path.join(root, 'link.js'), line: 1 }])
    assert.equal(await marks.mark(row), false);
  fs.unlinkSync(point.path);
  marks.begin(true);
  await marks.ready;
  assert.deepEqual(marks.values, []);
});

test('a workspace reset or revocation cancels an outstanding toggle before writing', async t => {
  const { open, store, root, point } = setup(t);
  let trusted = true;
  const { marks } = open({ trusted: () => trusted });
  const stale = marks.mark(point);
  marks.begin(true);
  assert.equal(await stale, false);
  const pending = marks.mark(point);
  trusted = false;
  assert.equal(await pending, false);
  marks.begin(true);
  assert.equal(await marks.mark(), false);
  assert.deepEqual(store.load(root), []);
});

test('the first adapter waits for disk validation, a replaced host cannot reserve a session', async t => {
  const { options, store, point, root } = setup(t);
  store.change(root, {}, point);
  const service = new DebugService(options);
  const owner = { id: 'test.fixture', activationEvents: ['onDebug'] };
  const reserve = () => service.update(owner.id, { kind: 'reserve', session: 1, name: 'First', type: 'test' });
  service.begin([owner]);
  const old = reserve();
  service.begin([owner]);
  assert.equal(await old, false);
  assert.deepEqual(await reserve(), { points: [point] });
  assert.deepEqual(service.snapshot().points, [point]);
});

test('a damaged file is preserved when an edit fails', async t => {
  const { options, point, filename } = setup(t);
  fs.writeFileSync(filename, '{broken');
  const service = new DebugService(options);
  service.begin([{ id: 'test.fixture' }]);
  assert.equal(await service.request({ action: 'toggle', ...point }), false);
  assert.match(service.snapshot().error, /depurador/);
  assert.equal(fs.readFileSync(filename, 'utf8'), '{broken');
});
