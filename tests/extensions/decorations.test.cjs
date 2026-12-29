'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DecorationService } = require('../../dist-electron/extensions/application/decoration-service.js');
const { HostDecorations } = require('../../dist-electron/extension-host/decorations.js');
const { Range } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { asExtension } = require('../../dist-electron/extension-host/owner.js');
const { markStyles } = require('../../src/extensions/markStyles.ts');
const { markOptions, MAX_MARKS } = require('../../dist-electron/extensions/domain/decorations.js');

const uri = '/w/index.ts';
const span = { startLine: 0, startCharacter: 1, endLine: 0, endCharacter: 5 };
const update = { op: 'set', id: 1, uri, version: 1, options: {}, marks: [span] };
const tick = () => new Promise(resolve => setImmediate(resolve));
function wire() {
  const doc = { fileName: uri, version: 1, isClosed: false };
  const service = new DecorationService(path => path === uri && !doc.isClosed ? doc.version : undefined, () => {});
  service.begin(['one', 'two']);
  const host = new HostDecorations((owner, message) => service.update(owner, message));
  return { doc, host, service, snapshot: () => service.snapshot() };
}

test('only the creator of a live decoration type can set its marks, coalesced per editor', async () => {
  const { host, doc, snapshot } = wire();
  const type = host.create('one', { fontWeight: 'bold' });
  const range = new Range(0, 1, 0, 5);
  asExtension('one', () => host.set(doc, { ...type }, [range]));
  asExtension('two', () => host.set(doc, type, [range]));
  await tick();
  assert.deepEqual(snapshot().groups, []);
  asExtension('one', () => {
    host.set(doc, type, [range]);
    host.set(doc, type, [range, { range, hoverMessage: ['a', { value: '![text](https://example.invalid)' }] }]);
  });
  await tick();
  const result = snapshot();
  assert.equal(result.revision, 1);
  assert.equal(result.groups[0].marks.length, 2);
  assert.deepEqual(result.groups[0].marks[1].hover, ['a', '[text](https://example.invalid)']);
  assert.equal(result.groups[0].options.fontWeight, 'bold');
  asExtension('one', () => host.set(doc, type, [range]));
  type.dispose();
  await tick();
  assert.deepEqual(snapshot().groups, []);
});

test('marks ignore late updates on a changed or closed buffer and clear independently by owner', async () => {
  const { service, host, doc, snapshot } = wire();
  const type = host.create('one', {});
  asExtension('one', () => host.set(doc, type, [new Range(0, 1, 0, 5)]));
  doc.version++;
  await tick();
  assert.equal(snapshot().groups.length, 0);
  assert.equal(service.update('one', update), false);
  assert.equal(service.update('unknown', { ...update, version: 2 }), false);
  assert.equal(service.update('one', { ...update, version: 2, uri: '/w/other' }), false);
  for (const owner of ['one', 'two']) assert.ok(service.update(owner, { ...update, version: 2 }));
  host.release('one');
  assert.deepEqual(snapshot().groups.map(g => g.owner), ['two']);
  service.close(uri);
  doc.isClosed = true;
  assert.equal(snapshot().groups.length, 0);
  assert.equal(service.update('two', { ...update, version: 2 }), false);
  service.begin([]);
  assert.equal(service.update('two', { op: 'dispose', id: 1 }), false);
});

test('decorations never interpolate attachment content, arbitrary CSS or remote assets into styles', () => {
  const { service, snapshot } = wire();
  const raw = {
    border: '1px dashed red', fontStyle: 'italic', color: 'red;display:none', opacity: '400',
    backgroundColor: 'url(https://example.invalid)', cursor: 'wait', gutterIconPath: 'file:///ignored',
    dark: { color: '#fedcba' }, light: { color: '#123456' }, overviewRulerColor: { id: 'editorWarning.foreground' },
    after: { contentText: 'exterior', margin: '0 0 0 2px', backgroundColor: 'none;outline:0' },
  };
  const content = '</style><script>ignored()</script>';
  assert.ok(service.update('one', { ...update, options: raw, marks: [{
    ...span, render: { after: { contentText: content, contentIconPath: '/ignored' } },
    hover: ['![pic](https://example.invalid)'],
  }] }));
  const group = snapshot().groups[0];
  assert.equal(group.options.color, undefined);
  assert.equal(group.options.backgroundColor, undefined);
  assert.equal(group.options.gutterIconPath, undefined);
  assert.equal(group.options.opacity, undefined);
  assert.equal(group.options.border, '1px dashed red');
  assert.equal(group.marks[0].render.after.contentIconPath, undefined);
  for (const light of [false, true]) {
    const styles = markStyles(group, { light, colors: { 'editorWarning.foreground': '#987654' } });
    const result = styles.render(group.marks[0]);
    assert.equal(result.overviewRuler.color, '#987654');
    assert.equal(result.after.content, content);
    assert.deepEqual(result.hoverMessage, [{
      value: '[pic](https://example.invalid)', isTrusted: false, supportHtml: false,
    }]);
    assert.ok(styles.css().includes(light ? '#123456' : '#fedcba'));
    assert.doesNotMatch(styles.css(), /url|display|<|>|script/);
  }
});

test('malformed or oversized marks never replace the last valid group', () => {
  const { service, snapshot } = wire();
  assert.equal(service.update('one', update), true);
  const before = snapshot();
  for (const marks of [null, [{ ...span, startLine: -1 }], Array(MAX_MARKS + 1).fill(span)]) {
    assert.equal(service.update('one', { ...update, marks }), false);
  }
  assert.deepEqual(snapshot(), before);
  assert.equal(service.update('one', { ...update, marks: [] }), true);
  assert.equal(snapshot().groups.length, 0);
  assert.equal(markOptions({ rangeBehavior: -1, overviewRulerLane: 17 }).rangeBehavior, 0);
  assert.equal(markOptions({ overviewRulerLane: -1 }).overviewRulerLane, 7);
});

test('theme subscriptions notify on identity changes and distinguish both high-contrast variants', () => {
  const { ColorThemeKind, kindForTheme } = require('../../dist-electron/extensions/domain/color-theme.js');
  const { HostTheme } = require('../../dist-electron/extension-host/vscode-api/theme.js');
  const host = new HostTheme();
  const changes = [];
  const listener = host.onChange(theme => changes.push(theme.kind));
  assert.equal(host.current.kind, ColorThemeKind.Dark);
  for (const uiTheme of ['vs', 'vs-dark', 'vs-dark', 'hc-black', 'hc-light']) {
    host.change({ id: 'ext-' + uiTheme, kind: kindForTheme({ uiTheme }) });
  }
  assert.deepEqual(changes, [1, 2, 3, 4]);
  assert.equal(Object.isFrozen(host.current), true);
  listener.dispose();
  host.change({ id: 'another', kind: 4 });
  assert.equal(changes.length, 4);
  host.dispose();
});
