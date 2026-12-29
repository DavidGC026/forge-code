const test = require('node:test');
const assert = require('node:assert/strict');
const { WorkbenchUi } = require('../../dist-electron/extensions/application/workbench-ui.js');
const { HostWindowUi } = require('../../dist-electron/extension-host/vscode-api/window-ui.js');
const { UI_TEXT_LIMIT, UI_INPUT_LIMIT } = require('../../dist-electron/extensions/domain/workbench-ui.js');
const { CancellationTokenSource } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { filterChoices } = require('../../src/extensions/filterChoices.ts');
const tick = () => new Promise(resolve => setImmediate(resolve));

function wire(t, ports = {}) {
  const extensions = new Map();
  let text = 'initial';
  const ui = new WorkbenchUi({
    changed() {}, callback: async (owner, event) => extensions.get(owner).accept(event),
    clipboard: { readText: () => text, writeText: value => { text = value; } },
    trusted: () => true, canInteract: () => true, ...ports,
  });
  for (const id of ['a.test', 'b.test']) {
    extensions.set(id, new HostWindowUi(op => ui.handle(id, structuredClone(op)), assert.fail));
  }
  ui.begin([...extensions.keys()]);
  t.after(() => ui.reset());
  return { ui, a: extensions.get('a.test'), b: extensions.get('b.test'), read: () => text };
}

test('coalesces lines, reveals one channel, bounds text, clears and disposes per owner', async t => {
  const { a, b, ui } = wire(t);
  const one = a.createOutputChannel('Logs');
  const two = b.createOutputChannel('Logs', { log: true });
  one.appendLine('before');
  one.replace('only');
  one.appendLine(' this');
  one.show(true);
  two.debug('invisible');
  two.warn('careful');
  await tick();
  const { channels, reveal } = ui.snapshot();
  assert.equal(channels[0].text, 'only this\n');
  assert.equal(channels[1].text, '[warn] careful\n');
  assert.equal(reveal.key, channels[0].key);
  assert.equal(reveal.preserveFocus, true);
  one.append('x'.repeat(UI_TEXT_LIMIT + 1) + 'end');
  await tick();
  assert.equal(channels[0].text.length, UI_TEXT_LIMIT);
  assert.ok(channels[0].text.endsWith('end') && channels[0].clipped);
  await ui.act({ key: channels[0].key, action: 'clear' });
  assert.equal(channels[0].text, '');
  assert.equal(channels[0].clipped, false);
  one.hide();
  assert.equal(ui.snapshot().reveal.show, false);
  await a.dispose();
  assert.deepEqual(ui.snapshot().channels.map(c => c.owner), ['b.test']);
  assert.equal(ui.snapshot().reveal, undefined);
  one.append('late');
  two.dispose();
  assert.equal(ui.snapshot().channels.length, 0);
});

test('quick pick preserves identities, selection order and callbacks outside IPC', async t => {
  const { a, ui } = wire(t);
  const items = [{ label: 'header', kind: -1 }, { label: 'A', hidden() {} }, { label: 'A', description: 'blue' }];
  let focused;
  const answer = a.showQuickPick(Promise.resolve(items), {
    matchOnDescription: true, canPickMany: true, onDidSelectItem: item => { focused = item; },
  });
  await tick();
  const [{ key, question }] = structuredClone(ui.snapshot()).prompts;
  assert.deepEqual(filterChoices(question, 'Blue'), { rows: [0, 2], selectable: [2] });
  assert.deepEqual(filterChoices(question, 'Z'), { rows: [], selectable: [] });
  await ui.act({ key, action: 'focus', index: 1 });
  assert.equal(focused, items[1]);
  for (const indices of [[0], [1, 1], [-1], [99], ['1']]) {
    assert.equal((await ui.act({ key, action: 'pick', indices })).ok, false);
  }
  await ui.act({ key, action: 'pick', indices: [2, 1] });
  const selected = await answer;
  assert.equal(selected[0], items[2]);
  assert.equal(selected[1], items[1]);
  assert.equal((await ui.act({ key, action: 'pick', indices: [1] })).ok, false);
});

test('text validation rejects errors, accepts warnings and ignores late answers', async t => {
  const { a, ui } = wire(t);
  let resume;
  const answer = a.showInputBox({ validateInput: async value => {
    if (value === 'slow') return new Promise(resolve => { resume = resolve; });
    return value === 'valid' ? { severity: 2, message: 'warn' } : 'error';
  } });
  const [{ key }] = ui.snapshot().prompts;
  const input = value => ui.act({ key, action: 'input', value });
  assert.equal((await input('bad')).severity, 3);
  assert.equal((await input('x'.repeat(UI_INPUT_LIMIT + 1))).ok, false);
  const pending = input('slow');
  assert.deepEqual(await input('valid'), { ok: true, severity: 2, message: 'warn' });
  resume(undefined);
  assert.equal((await pending).ok, false);
  assert.equal(await answer, 'valid');
});

test('cancellation removes a live input and cancels even an unresolved list', async t => {
  const { a, ui } = wire(t);
  const cancel = new CancellationTokenSource();
  const unanswered = a.showQuickPick(new Promise(() => {}), {}, cancel.token);
  const input = a.showInputBox({}, cancel.token);
  assert.equal(ui.snapshot().prompts.length, 1);
  cancel.cancel();
  assert.equal(await unanswered, undefined);
  assert.equal(await input, undefined);
  assert.equal(ui.snapshot().prompts.length, 0);
  assert.equal(await a.showInputBox({}, cancel.token), undefined);
  cancel.dispose();
});

test('progress reports add increments, cancel cooperatively and always release', async t => {
  const { a, ui } = wire(t);
  const work = a.withProgress({ location: 15, cancellable: true }, (progress, token) => {
    progress.report({ increment: 10 });
    progress.report({ message: 'working', increment: 12 });
    return new Promise(resolve => token.onCancellationRequested(() => resolve('cancelled')));
  });
  await tick();
  const [entry] = ui.snapshot().progress;
  assert.equal(entry.percent, 22);
  assert.equal(entry.message, 'working');
  await ui.act({ key: entry.key, action: 'cancel' });
  assert.equal(await work, 'cancelled');
  assert.equal(ui.snapshot().progress.length, 0);
  await assert.rejects(a.withProgress({ location: 10 }, () => { throw new Error('stop'); }), /stop/);
  assert.equal(ui.snapshot().progress.length, 0);
});

test('clipboard requires explicit consent per operation and rechecks trust without disclosing the text', async t => {
  let trusted = true;
  const { a, ui, read } = wire(t, { trusted: () => trusted });
  const act = action => ui.act({ key: ui.snapshot().prompts[0].key, action });
  const denied = a.clipboard.writeText('private');
  assert.ok(!JSON.stringify(ui.snapshot()).includes('private'));
  await act('cancel');
  await assert.rejects(denied);
  assert.equal(read(), 'initial');
  const accepted = a.clipboard.writeText('private');
  await act('allow');
  await accepted;
  assert.equal(read(), 'private');
  const readBack = a.clipboard.readText();
  assert.ok(!JSON.stringify(ui.snapshot()).includes('private'));
  await act('allow');
  assert.equal(await readBack, 'private');
  const revoked = a.clipboard.readText();
  trusted = false;
  assert.equal((await act('allow')).ok, false);
  ui.dismiss();
  await assert.rejects(revoked);
  await assert.rejects(a.clipboard.readText());
  assert.equal(ui.snapshot().prompts.length, 0);
});

test('generation and owner boundaries reject stale or invalid payloads', async t => {
  const { a, b, ui } = wire(t);
  const lost = a.showInputBox();
  const other = b.showInputBox();
  const [first] = ui.snapshot().prompts;
  await a.dispose();
  assert.equal(await lost, undefined);
  assert.equal(ui.snapshot().prompts.length, 1);
  ui.begin(['a.test']);
  assert.equal(await other, undefined);
  assert.equal((await ui.act({ key: first.key, action: 'input', value: 'new' })).ok, false);
  await assert.rejects(b.showInputBox(), { code: 'INVALID_PAYLOAD' });
  for (const invalid of [null, {}, { id: -1, op: 'dispose' }, { id: 1, op: 'output.create', name: '' },
    { id: 1, op: 'question', question: { type: 'permission' } },
    { id: 1, op: 'clipboard', operation: 'readFile' }]) {
    await assert.rejects(ui.handle('a.test', invalid), { code: 'INVALID_PAYLOAD' });
  }
  a.resume();
  const restored = a.showInputBox();
  assert.notEqual(ui.snapshot().prompts[0].key, first.key);
  ui.dismiss();
  assert.equal(await restored, undefined);
});

test('timeouts and absent windows release questions', async t => {
  const { a, ui } = wire(t, { timeoutMs: 8 });
  assert.equal(await a.showInputBox(), undefined);
  assert.equal(ui.snapshot().prompts.length, 0);
  const { b } = wire(t, { canInteract: () => false });
  assert.equal(await b.showQuickPick(['no window']), undefined);
});
