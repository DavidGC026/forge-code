'use strict';

// Edits: the pure application of them, the all-or-nothing service that
// validates versions, and the containers extensions build.

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  applyTextEdits,
  isTextEditPayload,
  offsetAt,
  lineStarts,
} = require('../../dist-electron/extensions/domain/text-edits.js');
const {
  WorkspaceEditService,
  parseWorkspaceEdit,
} = require('../../dist-electron/extensions/application/workspace-edit-service.js');
const {
  DocumentMirror,
} = require('../../dist-electron/extensions/application/document-mirror.js');
const {
  TextEdit,
  TextEditorEdit,
  WorkspaceEdit,
} = require('../../dist-electron/extension-host/vscode-api/workspace-edit.js');
const {
  Position,
  Range,
} = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { applyEditsToText } = require('../../src/extensions/documentSync.ts');

const edit = (startLine, startCharacter, endLine, endCharacter, newText) => ({
  startLine,
  startCharacter,
  endLine,
  endCharacter,
  newText,
});

// ── Pure application ────────────────────────────────────────────────────

test('edits address the original text, so several apply together correctly', () => {
  const content = 'const viejo = 1;\nconst otro = viejo;';

  const result = applyTextEdits(content, [
    edit(0, 6, 0, 11, 'nuevo'),
    edit(1, 13, 1, 18, 'nuevo'),
  ]);

  assert.equal(result.ok, true);
  assert.equal(result.content, 'const nuevo = 1;\nconst otro = nuevo;');
});

test('order of declaration does not matter: positions are resolved first', () => {
  const content = 'abcdef';
  const forwards = applyTextEdits(content, [edit(0, 0, 0, 1, 'X'), edit(0, 5, 0, 6, 'Y')]);
  const backwards = applyTextEdits(content, [edit(0, 5, 0, 6, 'Y'), edit(0, 0, 0, 1, 'X')]);

  assert.equal(forwards.content, 'XbcdeY');
  assert.equal(forwards.content, backwards.content, 'the declared order does not change the result');
});

test('overlapping edits are refused, never merged', () => {
  const result = applyTextEdits('0123456789', [edit(0, 0, 0, 5, 'uno'), edit(0, 3, 0, 8, 'dos')]);

  assert.equal(result.ok, false);
  assert.equal(result.failure.code, 'overlapping');
});

test('touching edits are fine: an insert at the end of a replace is not an overlap', () => {
  const result = applyTextEdits('abcdef', [edit(0, 0, 0, 3, 'X'), edit(0, 3, 0, 3, '-')]);

  assert.equal(result.ok, true);
  assert.equal(result.content, 'X-def');
});

test('two inserts at the same point keep the order they were declared in', () => {
  const result = applyTextEdits('ab', [edit(0, 1, 0, 1, 'uno'), edit(0, 1, 0, 1, 'dos')]);

  assert.equal(result.content, 'aunodosb');
});

test('a backwards range is normalised instead of rejected', () => {
  const result = applyTextEdits('abcdef', [edit(0, 4, 0, 1, 'X')]);

  assert.equal(result.ok, true);
  assert.equal(result.content, 'aXef');
});

test('positions past the end clamp to the line, and multiline edits work', () => {
  const content = 'uno\ndos\ntres';
  const starts = lineStarts(content);

  assert.equal(offsetAt(content, starts, 0, 99), 3, 'clamped to the line, not the document');
  assert.equal(offsetAt(content, starts, 99, 0), 8, 'clamped to the last line');

  const result = applyTextEdits(content, [edit(0, 2, 2, 1, 'X')]);
  assert.equal(result.content, 'unXres');
});

test('an edit with no newText is refused rather than treated as a delete', () => {
  const result = applyTextEdits('abc', [{ startLine: 0, startCharacter: 0, endLine: 0, endCharacter: 1 }]);

  assert.equal(result.ok, false);
  assert.equal(result.failure.code, 'invalid');
  assert.equal(isTextEditPayload({ startLine: 0 }), false);
  assert.equal(isTextEditPayload(edit(0, 0, 0, 1, '')), true);
});

test('an empty edit list leaves the content untouched', () => {
  assert.deepEqual(applyTextEdits('abc', []), { ok: true, content: 'abc' });
});

test('the renderer applies edits the same way main computed them', () => {
  // The two implementations must agree: main validated against its own
  // result, and a divergence here would apply something else to the buffer.
  const content = 'const viejo = 1;\nconst otro = viejo;';
  const edits = [edit(0, 6, 0, 11, 'nuevo'), edit(1, 13, 1, 18, 'nuevo')];

  assert.equal(applyEditsToText(content, edits), applyTextEdits(content, edits).content);
  assert.equal(
    applyEditsToText('0123456789', [edit(0, 0, 0, 5, 'a'), edit(0, 3, 0, 8, 'b')]),
    null,
    'and both refuse overlaps',
  );
});

// ── Service ─────────────────────────────────────────────────────────────

function createService({ open = {}, disk = {}, rendererFails = false, refuse = [], options = {} } = {}) {
  const mirror = new DocumentMirror({});
  for (const [uri, document] of Object.entries(open)) {
    mirror.apply({
      kind: 'open',
      document: {
        uri,
        languageId: 'plaintext',
        version: document.version ?? 1,
        content: document.content,
        isDirty: false,
      },
    });
  }
  const written = [];
  const rendererEdits = [];
  const files = { ...disk };

  const service = new WorkspaceEditService({
    mirror,
    authorise: async (uri) => {
      if (refuse.includes(uri)) throw new Error(`"${uri}" fuera de política`);
    },
    readFile: async (uri) => {
      if (!(uri in files)) throw new Error(`"${uri}" no existe`);
      return files[uri];
    },
    writeFile: async (uri, content) => {
      files[uri] = content;
      written.push(uri);
    },
    applyInRenderer: async (uri, edits) => {
      rendererEdits.push({ uri, edits });
      return !rendererFails;
    },
    ...options,
  });

  return { service, mirror, files, written, rendererEdits };
}

test('a multi-file edit applies to the open buffer and to the closed file', async () => {
  const s = createService({
    open: { '/w/abierto.ts': { content: 'const viejo = 1;', version: 3 } },
    disk: { '/w/cerrado.ts': 'const viejo = 2;' },
  });

  const result = await s.service.apply({
    files: [
      { uri: '/w/abierto.ts', version: 3, edits: [edit(0, 6, 0, 11, 'nuevo')] },
      { uri: '/w/cerrado.ts', version: null, edits: [edit(0, 6, 0, 11, 'nuevo')] },
    ],
  }, 'acme.demo');

  assert.equal(result.applied, true);
  assert.deepEqual(result.files, ['/w/abierto.ts', '/w/cerrado.ts']);
  assert.equal(s.files['/w/cerrado.ts'], 'const nuevo = 2;', 'the closed file was written');
  assert.deepEqual(s.rendererEdits[0].uri, '/w/abierto.ts', 'the open one went to the editor');
  assert.deepEqual(s.written, ['/w/cerrado.ts'], 'and only the closed one was written to disk');
});

test('a stale version rejects the whole edit, touching nothing', async () => {
  const s = createService({
    open: { '/w/a.ts': { content: 'viejo', version: 7 } },
    disk: { '/w/b.ts': 'viejo' },
  });

  const result = await s.service.apply({
    files: [
      { uri: '/w/b.ts', version: null, edits: [edit(0, 0, 0, 5, 'nuevo')] },
      { uri: '/w/a.ts', version: 5, edits: [edit(0, 0, 0, 5, 'nuevo')] },
    ],
  }, 'acme.demo');

  assert.equal(result.applied, false);
  assert.match(result.reason, /cambió mientras/);
  assert.deepEqual(result.files, []);
  assert.equal(s.files['/w/b.ts'], 'viejo', 'the other file was never written');
  assert.deepEqual(s.rendererEdits, []);
});

test('an overlap anywhere rejects the whole edit before writing anything', async () => {
  const s = createService({ disk: { '/w/a.ts': '0123456789', '/w/b.ts': 'abc' } });

  const result = await s.service.apply({
    files: [
      { uri: '/w/b.ts', version: null, edits: [edit(0, 0, 0, 1, 'X')] },
      { uri: '/w/a.ts', version: null, edits: [edit(0, 0, 0, 5, 'uno'), edit(0, 3, 0, 8, 'dos')] },
    ],
  }, 'acme.demo');

  assert.equal(result.applied, false);
  assert.match(result.reason, /solapan/);
  assert.deepEqual(s.written, [], 'nothing was written, not even the valid file');
});

test('a path outside the policy rejects the edit', async () => {
  const s = createService({ disk: { '/etc/passwd': 'x' }, refuse: ['/etc/passwd'] });

  await assert.rejects(
    s.service.apply({ files: [{ uri: '/etc/passwd', version: null, edits: [edit(0, 0, 0, 1, 'X')] }] }, 'acme.demo'),
    /fuera de política/,
  );
  assert.deepEqual(s.written, []);
});

test('an edit against a version that matches is applied', async () => {
  const s = createService({ open: { '/w/a.ts': { content: 'viejo', version: 4 } } });

  const result = await s.service.apply({
    files: [{ uri: '/w/a.ts', version: 4, edits: [edit(0, 0, 0, 5, 'nuevo')] }],
  }, 'acme.demo');

  assert.equal(result.applied, true);
});

test('a null version skips the check, as VS Code allows for closed files', async () => {
  const s = createService({ open: { '/w/a.ts': { content: 'viejo', version: 9 } } });

  const result = await s.service.apply({
    files: [{ uri: '/w/a.ts', version: null, edits: [edit(0, 0, 0, 5, 'nuevo')] }],
  }, 'acme.demo');

  assert.equal(result.applied, true);
});

test('a renderer that cannot apply reports what was already done', async () => {
  const s = createService({
    open: { '/w/a.ts': { content: 'viejo', version: 1 } },
    disk: { '/w/b.ts': 'viejo' },
    rendererFails: true,
  });

  const result = await s.service.apply({
    files: [
      { uri: '/w/b.ts', version: null, edits: [edit(0, 0, 0, 5, 'nuevo')] },
      { uri: '/w/a.ts', version: 1, edits: [edit(0, 0, 0, 5, 'nuevo')] },
    ],
  }, 'acme.demo');

  assert.equal(result.applied, false);
  assert.deepEqual(result.files, ['/w/b.ts'], 'what did happen is reported, not hidden');
  assert.match(result.reason, /no pudo aplicar/);
});

test('a malformed edit is refused at the boundary', async () => {
  const s = createService();

  assert.equal(parseWorkspaceEdit(null), null);
  assert.equal(parseWorkspaceEdit({ files: 'no' }), null);
  assert.equal(parseWorkspaceEdit({ files: [{ uri: '', edits: [] }] }), null);
  assert.equal(parseWorkspaceEdit({ files: [{ uri: '/w/a', edits: [{ bad: true }] }] }), null);

  await assert.rejects(s.service.apply({ files: 'nope' }, 'acme.demo'), (err) => {
    assert.equal(err.code, 'INVALID_PAYLOAD');
    return true;
  });
});

test('an edit with no files is a no-op that succeeds', async () => {
  const s = createService();
  assert.deepEqual(await s.service.apply({ files: [] }, 'acme.demo'), { applied: true, files: [] });
});

// ── Containers (host) ───────────────────────────────────────────────────

test('WorkspaceEdit collects per file, in order, and serialises with versions', () => {
  const edit = new WorkspaceEdit();
  edit.replace('/w/a.ts', new Range(0, 0, 0, 3), 'uno');
  edit.insert('/w/a.ts', new Position(1, 0), 'dos');
  edit.delete('/w/b.ts', new Range(2, 0, 2, 5));

  assert.equal(edit.size, 2);
  assert.equal(edit.has('/w/a.ts'), true);
  assert.equal(edit.get('/w/a.ts').length, 2);
  assert.deepEqual(edit.entries().map(([uri]) => uri.fsPath), ['/w/a.ts', '/w/b.ts']);

  const payload = edit.serialize((uri) => (uri === '/w/a.ts' ? 4 : null));
  assert.deepEqual(payload.files[0], {
    uri: '/w/a.ts',
    version: 4,
    edits: [
      { startLine: 0, startCharacter: 0, endLine: 0, endCharacter: 3, newText: 'uno' },
      { startLine: 1, startCharacter: 0, endLine: 1, endCharacter: 0, newText: 'dos' },
    ],
  });
  assert.equal(payload.files[1].version, null);
});

test('set replaces the edits of a file, and an empty set removes it', () => {
  const edit = new WorkspaceEdit();
  edit.replace('/w/a.ts', new Range(0, 0, 0, 1), 'x');
  edit.set('/w/a.ts', [TextEdit.replace(new Range(1, 0, 1, 1), 'y')]);
  assert.deepEqual(edit.get('/w/a.ts').map((e) => e.newText), ['y']);

  edit.set('/w/a.ts', []);
  assert.equal(edit.has('/w/a.ts'), false);
});

test('file operations say they are unsupported instead of being ignored', () => {
  const edit = new WorkspaceEdit();

  assert.throws(() => edit.createFile(), /workspace\.fs\.writeFile/);
  assert.throws(() => edit.deleteFile(), /workspace\.fs\.delete/);
  assert.throws(() => edit.renameFile(), /workspace\.fs\.rename/);
});

test('TextEdit factories build the ranges VS Code documents', () => {
  assert.equal(TextEdit.insert(new Position(1, 2), 'x').range.isEmpty, true);
  assert.equal(TextEdit.delete(new Range(0, 0, 0, 3)).newText, '');
  assert.equal(TextEdit.replace(new Range(0, 0, 0, 3), 'x').newText, 'x');
});

test('the editor builder collects synchronously and refuses use after closing', () => {
  const builder = new TextEditorEdit();
  builder.replace(new Range(0, 0, 0, 1), 'x');
  builder.insert(new Position(1, 0), 'y');
  builder.delete(new Range(2, 0, 2, 1));

  const edits = builder.close();
  assert.deepEqual(edits.map((e) => e.newText), ['x', 'y', '']);
  assert.throws(() => builder.insert(new Position(0, 0), 'z'), /ya se cerró/);
});

test('the builder accepts a position where a range is expected, as VS Code does', () => {
  const builder = new TextEditorEdit();
  builder.replace(new Position(3, 1), 'x');

  const [collected] = builder.close();
  assert.equal(collected.range.isEmpty, true);
  assert.equal(collected.range.start.line, 3);
});

test('a change while validating a second file cancels the whole plan before any writes', async () => {
  const { mirror } = createService({ open: { '/w/open.txt': { content: 'before', version: 1 } } });
  const service = new WorkspaceEditService({
    mirror, authorise: async () => {},
    readFile: async () => {
      mirror.apply({ kind: 'change', uri: '/w/open.txt', version: 2, content: 'during validation' });
      return 'closed';
    },
    writeFile: assert.fail, applyInRenderer: assert.fail,
  });
  const result = await service.apply({ files: [
    { uri: '/w/open.txt', version: 1, edits: [edit(0, 0, 0, 1, 'x')] },
    { uri: '/w/closed.txt', version: null, edits: [edit(0, 0, 0, 1, 'x')] },
  ] }, 'acme.demo');
  assert.equal(result.applied, false);
  assert.deepEqual(result.files, []);
});

function projectRename(review) {
  let active = true;
  const setup = createService({
    open: { '/w/origen': { content: 'original', version: 3 } }, disk: { '/w/ref': 'original' },
    options: {
      registeredRename: (owner, id) => active && owner === 'a' && id === 7,
      reviewRename: async (owner, files) => {
        assert.equal(owner, 'a');
        assert.equal(files.length, 2);
        return review(setup, () => { active = false; });
      },
    },
  });
  const request = {
    rename: { uri: '/w/origen', version: 3, provider: 7 },
    files: [
      { uri: '/w/origen', version: 3, edits: [edit(0, 0, 0, 8, 'nuevo')] },
      { uri: '/w/ref', version: null, edits: [edit(0, 0, 0, 8, 'nuevo')] },
    ],
  };
  return { ...setup, request };
}

test('a multi-file rename waits for approval and checks all revisions again before the first write', async () => {
  for (const review of [
    () => false,
    state => { state.files['/w/ref'] = 'external'; return true; },
    state => { state.mirror.apply({ kind: 'change', uri: '/w/origen', version: 4, content: 'typed' }); return true; },
    state => { state.mirror.apply({ kind: 'close', uri: '/w/origen' }); return true; },
    (_, disable) => { disable(); return true; },
  ]) {
    const s = projectRename(review);
    const result = await s.service.apply(s.request, 'a');
    assert.equal(result.applied, false);
    assert.deepEqual(s.written, []);
    assert.deepEqual(s.rendererEdits, []);
  }
});

test('a local rename skips review and an approved project rename edits the open buffer and the closed file', async () => {
  const local = projectRename(assert.fail);
  local.request.files.pop();
  assert.equal((await local.service.apply(local.request, 'a')).applied, true);
  const s = projectRename(() => true);
  assert.equal((await s.service.apply(s.request, 'a')).applied, true);
  assert.equal(s.files['/w/ref'], 'nuevo');
  assert.equal(s.rendererEdits.length, 1);
});

test('a versioned document closed during refactoring cannot become an unchecked disk write', async () => {
  const s = createService({ disk: { '/w/ref': 'original' } });
  const entry = { uri: '/w/ref', version: 5, edits: [edit(0, 0, 0, 8, 'new')] };
  assert.equal((await s.service.apply({ files: [entry] }, 'a')).applied, false);
  await assert.rejects(s.service.apply({ files: [entry, entry] }, 'a'), { code: 'INVALID_PAYLOAD' });
  assert.equal(s.files['/w/ref'], 'original');
});

test('a disk-only TextDocument checks the content read by its extension and updates only after actual writes', async () => {
  const { submitEdit } = require('../../dist-electron/extension-host/submit-edit.js');
  const { DocumentRegistry } = require('../../dist-electron/extension-host/document-registry.js');
  const uri = '/w/closed.txt';
  const docs = new DocumentRegistry();
  const doc = docs.adopt({ uri, languageId: 'plaintext', content: 'before', version: 1, isDirty: false });
  const state = createService({ disk: { [uri]: 'editor' } });
  const request = (_, payload, owner) => state.service.apply(payload, owner);
  const change = { files: [{ uri, version: null, edits: [edit(0, 0, 0, 6, 'after')] }] };
  const saved = [];
  docs.onDidSaveTextDocument(d => saved.push(d.getText()));
  assert.equal((await submitEdit(docs, 'owner', change, request)).applied, false);
  assert.equal(state.files[uri], 'editor');
  assert.equal(doc.getText(), 'before');
  state.files[uri] = 'before';
  assert.equal((await submitEdit(docs, 'owner', change, request)).applied, true);
  assert.equal(state.files[uri], 'after');
  assert.equal(doc.getText(), 'after');
  assert.equal(doc.version, 2);
  assert.equal(docs.openVersion(uri), null);
  assert.deepEqual(saved, ['after']);
  docs.dispose();
});
