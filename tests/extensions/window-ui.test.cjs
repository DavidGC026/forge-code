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

test('status items sort by priority, stay private until shown and clean up per extension', async t => {
  const { ui, a, b } = wire(t);
  const one = a.status.createStatusBarItem('build', 1, 20);
  const two = b.status.createStatusBarItem(2, 70);
  one.text = 'old';
  two.text = 'Second';
  await tick();
  assert.equal(ui.snapshot().status.length, 0);
  one.show();
  one.text = 'First';
  one.tooltip = { value: 'Build', isTrusted: true };
  one.color = { id: 'errorForeground' };
  two.show();
  await tick();
  const items = ui.snapshot().status;
  assert.deepEqual(items.map(i => [i.owner, i.label, i.right]), [['b.test', 'Second', true], ['a.test', 'First', false]]);
  assert.equal(items[1].tooltip, 'Build');
  assert.equal(items[1].color, 'errorForeground');
  const key = items[1].key;
  one.hide();
  one.show();
  await tick();
  assert.notEqual(ui.snapshot().status[1].key, key);
  await a.dispose();
  one.show();
  await tick();
  assert.deepEqual(ui.snapshot().status.map(item => item.label), ['Second']);
  two.dispose();
  two.dispose();
  assert.equal(ui.snapshot().status.length, 0);
});

test('status messages stack, restore the previous message and clean timers on shutdown', async t => {
  const { ui, a } = wire(t);
  const old = a.status.setStatusBarMessage('first');
  let done;
  const waiting = new Promise(resolve => { done = resolve; });
  a.status.setStatusBarMessage('second', waiting);
  await tick();
  assert.equal(ui.snapshot().status[0].label, 'second');
  done();
  await tick();
  assert.equal(ui.snapshot().status[0].label, 'first');
  old.dispose();
  assert.equal(ui.snapshot().status.length, 0);
  a.status.setStatusBarMessage('timed', 60000);
  await a.dispose();
  assert.equal(ui.snapshot().status.length, 0);
});

test('status actions reject stale clicks, hidden items and spoofed fields', async t => {
  const { ui, a } = wire(t);
  const item = a.status.createStatusBarItem('item', 2, -10);
  item.command = { command: 'sample', arguments: [{ neverLeavesHost() {} }] };
  item.text = 'Run';
  item.show();
  await tick();
  const first = ui.snapshot().status[0];
  assert.equal(first.actionable, true);
  assert.equal('command' in first, false);
  item.command = 'next';
  await tick();
  const invalid = { key: first.key, action: 'run', stamp: first.stamp };
  assert.equal((await ui.act(invalid)).ok, false);
  const next = ui.snapshot().status[0];
  assert.equal(next.key, first.key);
  await assert.rejects(ui.handle('a.test', { op: 'status', id: 1, item: { ...next, priority: NaN } }));
  await assert.rejects(ui.handle('a.test', { op: 'status', id: 1, item: { ...next, stamp: 0 } }));
  item.hide();
  assert.equal((await ui.act({ ...invalid, stamp: next.stamp })).ok, false);
});

test('setContext releases owned keys on disposal and protects Forge and other extensions', async t => {
  const { ui, a, b } = wire(t);
  await a.setContext('a.items', ['file', 'folder']);
  await a.setContext('a.map', { file: true });
  await b.setContext('b.ready', true);
  assert.deepEqual(ui.snapshot().context, [
    ['a.items', ['file', 'folder']], ['a.map', { file: true }], ['b.ready', true],
  ]);
  for (const key of ['a.items', 'isWorkspaceTrusted', 'resourceScheme', 'editorLangId', 'config.enabled', '__proto__']) {
    await assert.rejects(b.setContext(key, null), { code: 'INVALID_PAYLOAD' });
  }
  for (const value of [NaN, { deep: {} }, Array(257).fill('a'), 'x'.repeat(4097)]) {
    await assert.rejects(ui.handle('a.test', { op: 'context', key: 'a.key', value }), { code: 'INVALID_PAYLOAD' });
  }
  await a.setContext('a.map', undefined);
  await a.dispose();
  assert.deepEqual(ui.snapshot().context, [['b.ready', true]]);
  ui.begin(['a.test']);
  assert.equal(ui.snapshot().context, undefined);
  await assert.rejects(b.setContext('b.ready', false), { code: 'INVALID_PAYLOAD' });
});

function live(ui) {
  const [{ key, question }] = ui.snapshot().prompts;
  const { stamp } = question.quick;
  return change => ui.act({ key, stamp, action: 'quick', change }).then(reply => reply.ok);
}

test('entrada persistente, validación cambiante, cierre y reutilización', async t => {
  const { a, ui } = wire(t);
  const input = a.createInputBox();
  const accepted = [], changes = [], hidden = [];
  input.onDidChangeValue(value => {
    changes.push(value);
    input.validationMessage = value.length < 2 ? 'Falta texto' : { message: 'Revisar', severity: 2 };
  });
  input.onDidAccept(() => accepted.push(input.value));
  input.onDidHide(() => hidden.push(input.value));
  input.value = 'a';
  input.show();
  input.show();
  const first = live(ui);
  assert.equal(await first({ kind: 'value', value: 'z'.repeat(UI_INPUT_LIMIT + 1) }), false);
  assert.equal(await first({ kind: 'accept', indices: [] }), false);
  assert.equal(await first({ kind: 'value', value: 'hola' }), true);
  await tick();
  assert.deepEqual(changes, ['a', 'hola']);
  assert.equal(await first({ kind: 'accept', indices: [] }), true);
  assert.deepEqual(accepted, ['hola']);
  assert.equal(ui.snapshot().prompts.length, 1);
  input.enabled = false;
  await tick();
  assert.equal(await first({ kind: 'value', value: 'alterado' }), false);
  input.hide();
  input.hide();
  input.enabled = true;
  input.show();
  await tick();
  assert.equal(await first({ kind: 'accept', indices: [] }), false);
  assert.equal(await live(ui)({ kind: 'accept', indices: [] }), true);
  input.dispose();
  input.show();
  assert.deepEqual(accepted, ['hola', 'hola']);
  assert.deepEqual(hidden, ['hola', 'hola']);
  assert.equal(ui.snapshot().prompts.length, 0);
});

test('los botones y las selecciones conservan su identidad, incluso con etiquetas repetidas', async t => {
  const { a, ui } = wire(t);
  const { QuickInputButtons } = require('../../dist-electron/extension-host/vscode-api/quick-input.js');
  const custom = { iconPath: {}, tooltip: 'Más', internal() {} };
  const one = { label: 'Igual', private: 'PRIVATE-ITEM', buttons: [custom] };
  const two = { label: 'Igual', fn() {} };
  const list = a.createQuickPick();
  const events = [];
  list.items = [{ label: 'Cabecera', kind: -1 }, one, two];
  list.canSelectMany = true;
  list.buttons = [QuickInputButtons.Back];
  list.onDidTriggerButton(button => events.push(button === QuickInputButtons.Back));
  list.onDidTriggerItemButton(e => events.push(e.button === custom && e.item === one));
  list.onDidChangeActive(items => events.push(items[0] === two));
  list.onDidChangeSelection(items => events.push(items[0] === two && items[1] === one));
  list.onDidAccept(() => events.push(list.selectedItems[0] === two));
  list.show();
  assert.doesNotMatch(JSON.stringify(ui.snapshot()), /PRIVATE-ITEM/);
  const first = live(ui);
  for (const change of [{ kind: 'button', button: 1 }, { kind: 'button', button: 0, item: 2 },
    { kind: 'active', index: 0 }, { kind: 'selection', indices: [1,1] }, { kind: 'accept', indices: [9] }])
    assert.equal(await first(change), false);
  for (const change of [{ kind: 'button', button: 0 }, { kind: 'button', button: 0, item: 1 },
    { kind: 'active', index: 2 }, { kind: 'selection', indices: [2,1] }, { kind: 'accept', indices: [2,1] }])
    assert.equal(await first(change), true);
  assert.deepEqual(events, [true, true, true, true, true]);
  list.items = [two, one];
  await tick();
  assert.equal(await first({ kind: 'accept', indices: [1] }), false);
  assert.equal(await live(ui)({ kind: 'accept', indices: [0] }), true);
  assert.equal(list.selectedItems[0], two);
  list.dispose();
});

test('reemplaza el control de la misma extensión y descarta eventos de otra generación', async t => {
  const { ui, a, b } = wire(t);
  const first = a.createQuickPick();
  const second = a.createInputBox();
  const other = b.createInputBox();
  const closed = [];
  for (const [i, item] of [first, second, other].entries()) item.onDidHide(() => closed.push(i));
  first.show();
  const stale = live(ui);
  second.show();
  other.show();
  await tick();
  assert.deepEqual(closed, [0]);
  assert.equal(await stale({ kind: 'value', value: 'x' }), false);
  const current = ui.snapshot().prompts[0];
  assert.equal((await ui.act({ key: current.key, action: 'input', value: 'bypass' })).ok, false);
  assert.equal((await ui.act({ key: current.key, action: 'cancel' })).ok, true);
  await tick();
  assert.deepEqual(closed, [0, 1]);
  assert.deepEqual(ui.snapshot().prompts.map(p => p.owner), ['b.test']);
  ui.begin(['a.test']);
  await tick();
  assert.deepEqual(closed, [0, 1, 2]);
  assert.deepEqual(ui.snapshot().prompts, []);
});
