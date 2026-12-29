'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { NotebookRegistry } = require('../../dist-electron/extension-host/notebook-registry.js');
const { DocumentRegistry } = require('../../dist-electron/extension-host/document-registry.js');
const { NotebookCellData, NotebookData, NotebookRange, NotebookCellOutput, NotebookCellOutputItem } =
  require('../../dist-electron/extension-host/vscode-api/notebook-types.js');
const { Uri } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { currentExtension } = require('../../dist-electron/extension-host/owner.js');

const data = () => new NotebookData([new NotebookCellData(1, '# Title', 'markdown'),
  new NotebookCellData(2, '2+2', 'javascript')]);

test('notebook and text events share the cell document and release subscriptions per owner', async () => {
  const docs = new DocumentRegistry();
  const registry = new NotebookRegistry(docs);
  const one = registry.api('a');
  const two = registry.api('b');
  const seen = [];
  one.onDidOpenNotebookDocument(n => seen.push([currentExtension(), n.cellCount]));
  one.onDidChangeNotebookDocument(e => seen.push([currentExtension(), e.cellChanges[0].document.getText()]));
  two.onDidCloseNotebookDocument(n => seen.push([currentExtension(), n.isClosed]));
  const book = await one.openNotebookDocument('fixture.test', data());
  assert.equal(await two.openNotebookDocument(book.uri), book);
  assert.equal(book.isUntitled, true);
  const code = book.cellAt(1);
  assert.equal(code.document.uri.scheme, 'vscode-notebook-cell');
  assert.deepEqual(book.getCells(new NotebookRange(2, 1)), [code]);
  assert.equal(docs.textDocuments[1], code.document);
  assert.throws(() => book.cellAt(-1), RangeError);
  docs.change(code.document.fileName, { content: '3+3', version: 2 });
  assert.equal(book.version, 2);
  assert.equal(await book.save(), false);
  registry.release('a');
  assert.equal(code.document.isClosed, true);
  assert.equal(code.index, -1);
  assert.deepEqual(registry.all, []);
  assert.deepEqual(docs.textDocuments, []);
  await two.openNotebookDocument('second', data());
  assert.deepEqual(seen, [['a', 2], ['a', '3+3'], ['b', true]]);
  registry.release();
});

test('notebook saves snapshot outputs and skip success events for a new revision', async () => {
  const docs = new DocumentRegistry();
  const registry = new NotebookRegistry(docs);
  const saves = [];
  const json = NotebookCellOutputItem.json({ n: 4 });
  const init = data();
  init.cells[1].outputs = [new NotebookCellOutput([json])];
  const book = registry.open('author', Uri.file('/w/example.nb'), 'demo', init, async payload => {
    assert.equal(payload.cells[1].outputs[0].items[0], json);
    if (payload.cells[1].value === 'first') docs.change(book.cellAt(1).document.fileName,
      { content: 'newer', version: 3, isDirty: true });
    return true;
  });
  registry.api('other').onDidSaveNotebookDocument(n => saves.push(n.version));
  docs.change(book.cellAt(1).document.fileName, { content: 'first', version: 2, isDirty: true });
  assert.equal(await book.save(), false);
  assert.equal(book.isDirty, true);
  assert.equal(await book.save(), true);
  assert.equal(book.isDirty, false);
  assert.deepEqual(saves, [3]);
  assert.equal(new TextDecoder().decode(json.data), '{"n":4}');
  assert.equal(new NotebookRange(1, 3).with({ end: 1 }).isEmpty, true);
});

test('invalid notebook batches are rejected before opening any documents', async () => {
  const docs = new DocumentRegistry();
  const registry = new NotebookRegistry(docs);
  const api = registry.api('test');
  await assert.rejects(api.openNotebookDocument('test', new NotebookData([...data().cells, {}])), /válido/);
  await assert.rejects(api.openNotebookDocument('test', new NotebookData(Array(2001).fill(data().cells[0]))));
  assert.deepEqual(registry.all, []);
  assert.deepEqual(docs.textDocuments, []);
});
