'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { changedLines, releaseComparison } = require('../../src/components/Editor/comparison.ts');

test('comparison counts changed lines instead of total file sizes, with insertions and deletions', () => {
  const diff = (a, b, c, d) => ({
    originalStartLineNumber: a, originalEndLineNumber: b, modifiedStartLineNumber: c, modifiedEndLineNumber: d,
  });
  assert.equal(changedLines(null), null);
  assert.deepEqual(changedLines([]), { added: 0, removed: 0 });
  assert.deepEqual(changedLines([diff(0, 0, 1, 2), diff(20, 22, 22, 23), diff(45, 48, 46, 0)]),
    { added: 4, removed: 7 });
});

test('detaching a comparison closes its models in order and is safe to repeat', () => {
  const calls = [];
  let models = { original: { dispose: () => calls.push('left') }, modified: { dispose: () => calls.push('right') } };
  const editor = { getModel: () => models, setModel(next) { calls.push(next); models = next; } };
  releaseComparison(editor);
  releaseComparison(editor);
  releaseComparison(null);
  assert.deepEqual(calls, [null, 'left', 'right']);
});
