'use strict';
const test = require('node:test');
const path = require('node:path');
const assert = require('node:assert/strict');
const { resolveMatchers, readProblemMatchers, readProblemPatterns, problemLimits } =
  require('../../dist-electron/extensions/domain/problem-matchers.js');
const { VscodeManifestReader } = require('../../dist-electron/extensions/infrastructure/vscode-manifest-reader.js');
const { decodeInstalledExtensionRecord } = require('../../dist-electron/extensions/infrastructure/json-extension-registry.js');
const { TaskProblems } = require('../../dist-electron/extensions/application/task-problems.js');
const { OutputParser } = require('../../dist-electron/extensions/infrastructure/parse-task-output.js');
const parser = new OutputParser(3200);
const parse = (output, refs, record = {}) =>
  parser.parse({ output, matchers: resolveMatchers(record, refs) }, new AbortController().signal);

test('named patterns survive decoding, match colored lines and ignore malformed declarations', async () => {
  const pkg = require('../fixtures/extensions/host/tasks/package.json');
  const manifest = new VscodeManifestReader().read(JSON.stringify(pkg));
  const entry = decodeInstalledExtensionRecord(manifest.id, { ...manifest, dir: '/fixture' });
  const result = await parse('\x1b[33mtareas.txt:3:1-5: warning QA7: Revisa la tarea\x1b[0m\r\n', ['$revision'], entry);
  assert.deepEqual(result, [{ file: 'tareas.txt', matcher: 0, item: {
    source: 'Taller', code: 'QA7', message: 'Revisa la tarea', severity: 1,
    startLine: 2, startCharacter: 0, endLine: 2, endCharacter: 4,
  } }]);
  assert.deepEqual(readProblemPatterns([{ name: 'test', regexp: 'a', line: -1 }]), []);
  const problemMatchers = readProblemMatchers([
    { name: 'a', base: '$b' }, { name: 'b', base: '$a' }, { name: 'bad', pattern: { regexp: '[' } },
    { name: 'empty' }, { name: 'test', fileLocation: 'search', base: '$tsc' },
  ]);
  assert.equal(problemMatchers.length, 3);
  assert.deepEqual(await parse('hello', ['$bad', '$a', '$unknown'], { problemMatchers }), []);
});

test('compiler locations, warnings, codes, inheritance and looped ESLint rows use zero-based spans', async () => {
  const record = { problemMatchers: readProblemMatchers([{ name: 'my-tsc', base: '$tsc', source: 'test' }]) };
  const output = [
    'a b.ts(3,11): error TS2322: Wrong type',
    'code.c:9:2: warning: type mismatch',
    'demo.js: line 2, col 3, Error - Oops (no-unused-vars)',
    '/app/test.js', '  1:3  warning  First  semi', '  8:1  error  Second  semi',
    '/app/test2.js', '  2:8  error  Next file  eqeqeq',
  ].join('\n');
  const result = await parse(output, ['$my-tsc', '$gcc', '$eslint-compact', '$eslint-stylish'], record);
  assert.deepEqual(result.map(({ file, item: i }) => [file, i.startLine, i.startCharacter, i.severity, i.code]), [
    ['a b.ts', 2, 10, 0, 'TS2322'], ['code.c', 8, 1, 1, undefined], ['demo.js', 1, 2, 0, 'no-unused-vars'],
    ['/app/test.js', 0, 2, 1, 'semi'], ['/app/test.js', 7, 0, 0, 'semi'], ['/app/test2.js', 1, 7, 0, 'eqeqeq'],
  ]);
  assert.equal(result[0].item.source, 'test');
});

test('worker enforces item and time limits and accepts cancellation without blocking later jobs', async () => {
  const matches = await parse('script.ts(4,1): error TS1: Falla\n'.repeat(1800), ['$tsc']);
  assert.equal(matches.length, problemLimits.items);
  const input = { output: 'ok', matchers: resolveMatchers({}, ['$gcc']) };
  const controller = new AbortController();
  const pending = parser.parse(input, controller.signal);
  controller.abort();
  assert.equal(await pending, null);
  assert.equal(await new OutputParser(0).parse(input, new AbortController().signal), null);
  assert.deepEqual(await parser.parse(input, new AbortController().signal), []);
});

const root = path.resolve('fixture-project');
const card = { name: 'Compilar', owner: 'test.tasks', type: 'build', source: 'Demo' };
const turn = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
  const results = [];
  const options = {
    trusted: () => true, workspace: () => root,
    authorise: async (_owner, file) => file.endsWith('link.ts') ? path.resolve('outside') : file,
    file: async file => !file.endsWith('missing.ts'),
    publish: groups => results.push(groups),
    parse: (input, signal) => parser.parse(input, signal),
  };
  const service = new TaskProblems(options);
  service.begin([{ id: card.owner }]);
  return { service, options, results };
}

test('only existing files inside the canonical workspace can produce clickable diagnostics', async () => {
  const { service, results } = fixture();
  const count = await new Promise(resolve => {
    const monitor = service.start(card, ['$tsc'], resolve)(root);
    for (const file of ['app.ts', 'link.ts', 'missing.ts', '../outside.ts', 'scheme://api']) {
      monitor.data(file + '(2,1): err');
      monitor.data('or TS23: Problem\n');
    }
    monitor.end(true);
  });
  assert.equal(count, 1);
  assert.deepEqual(results.at(-1).map(group => group.uri), [path.join(root, 'app.ts')]);
  service.start({ ...card, name: 'Build 2' }, ['$gcc'], () => {});
  assert.equal(results.at(-1).length, 1);
  service.start(card, [], () => {});
  assert.deepEqual(results.at(-1), []);
});

test('a rerun, user cancellation, and a host reset discard obsolete parser output', async () => {
  const { service, results, options } = fixture();
  const pending = [];
  options.parse = (input, signal) => new Promise(resolve => pending.push({ input, signal, resolve }));
  const counts = [];
  function start(complete) {
    const monitor = service.start(card, ['$gcc'], count => counts.push(count))(root);
    monitor.data('x'.repeat(problemLimits.output + 42));
    monitor.end(complete);
  }
  start(false);
  assert.equal(pending.length, 0);
  start(true);
  start(true);
  assert.equal(pending[0].signal.aborted, true);
  assert.equal(pending[0].input.output.length, problemLimits.output);
  service.begin([]);
  assert.equal(pending[1].signal.aborted, true);
  pending.forEach(item => item.resolve([]));
  await turn();
  assert.deepEqual(counts, []);
  assert.deepEqual(results.at(-1), []);
});
