'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseExternalLink } = require('../../dist-electron/extensions/domain/extension-uri.js');
const { parseActivationEvent } = require('../../dist-electron/extensions/domain/activation-events.js');
const { UriService } = require('../../dist-electron/extensions/application/uri-service.js');
const { HostUriHandlers } = require('../../dist-electron/extension-host/uri-handlers.js');
const { Uri } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { currentExtension } = require('../../dist-electron/extension-host/owner.js');
const owner = 'sample.links';
const callback = 'forge://SAMPLE.links/vuelta%20final?key=demo#fin';
const records = [{ id: owner, activationEvents: ['onUri'] }, { id: 'sample.other', activationEvents: ['onUri'] }];

function setup(t) {
  const questions = [], calls = [], external = [], activations = [];
  const state = { trusted: true, approve: () => true };
  const host = new HostUriHandlers({
    send: async (id, name, payload) => name === 'uri' ? main.register(id, payload) : main.open(payload.value, id),
    warn: assert.fail,
  });
  const window = host.window(owner);
  const register = () => window.registerUriHandler({
    handleUri: async uri => { await Promise.resolve(); calls.push({ owner: currentExtension(), uri }); },
  });
  const main = new UriService({
    trusted: () => state.trusted,
    approve: async (...args) => { questions.push(args); return state.approve(); },
    activate: async (id, reason) => { activations.push([id, reason]); register(); },
    deliver: (id, payload) => host.accept(id, payload),
    open: async url => external.push(url),
  });
  main.begin(records);
  t.after(() => host.release());
  return { main, host, window, register, state, env: host.env(owner), calls, external, questions, activations };
}

test('onUri accepts only canonical extension authorities and web destinations without credentials', () => {
  assert.deepEqual(parseActivationEvent('onUri'), { kind: 'uri' });
  for (const value of [null, 'file:///tmp/a', 'command:run', 'http://example.org', 'https://u:p@example.org',
    'forge://sample.links:1/', 'forge://sample%2elinks/', 'forge://sample.links@other.one/', 'forge://owner',
    'forge://sample.links/%00', 'forge://sample.links/%q', 'forge://sample.links/\\foo', 'https://example.org/\n',
    'https://example.org/' + 'a'.repeat(16384)]) assert.equal(parseExternalLink(value), null);
  assert.equal(parseExternalLink(callback).owner, owner);
  assert.equal(parseExternalLink('https://example.org:8080/test').origin, 'https://example.org:8080');
});

test('only the addressed extension activates after consent, without leaking query or fragment to the prompt', async t => {
  const { main, state, questions, activations, calls } = setup(t);
  assert.equal(await main.open('forge://unknown.extension/path'), false);
  assert.equal(questions.length, 0);
  state.approve = () => false;
  assert.equal(await main.open(callback), false);
  assert.equal(activations.length, 0);
  state.approve = () => true;
  assert.equal(await main.open(callback), true);
  assert.deepEqual(activations, [[owner, 'onUri']]);
  assert.equal(calls[0].owner, owner);
  assert.equal(calls[0].uri.path, '/vuelta final');
  assert.equal(calls[0].uri.query, 'key=demo');
  assert.equal(calls[0].uri.fragment, 'fin');
  assert.doesNotMatch(JSON.stringify(questions), /vuelta|demo|#fin/);
});

test('external URI conversion is scoped and opening HTTPS needs fresh confirmation every time', async t => {
  const { env, state, questions, external } = setup(t);
  const local = Uri.parse(callback);
  assert.equal(await env.asExternalUri(local), local);
  await assert.rejects(env.asExternalUri(Uri.parse('forge://sample.other/return')));
  await assert.rejects(env.asExternalUri(Uri.file('/work')));
  assert.equal(await env.openExternal(Uri.file('/work')), false);
  const uri = Uri.parse('https://example.org/authorize?key=demo');
  assert.equal(await env.openExternal(uri), true);
  state.approve = () => false;
  assert.equal(await env.openExternal(uri), false);
  assert.equal(questions.length, 2);
  assert.doesNotMatch(JSON.stringify(questions), /authorize|demo/);
  assert.deepEqual(external, [uri.toString()]);
});

test('consent cannot follow a replaced handler, a new generation or a revoked workspace', async t => {
  const { state, main, host, register, calls, questions } = setup(t);
  const sub = register();
  assert.throws(register, /duplicado/);
  assert.equal(await host.accept('sample.other', { id: 1, value: callback }), false);
  assert.equal(await host.accept(owner, { id: 1, value: 'forge://sample.other/return' }), false);
  let approve;
  state.approve = () => new Promise(resolve => { approve = resolve; });
  const first = main.open(callback);
  assert.equal(await main.open(callback), false);
  sub.dispose();
  register();
  approve(true);
  assert.equal(await first, false);
  const second = main.open(callback);
  main.begin(records);
  approve(true);
  assert.equal(await second, false);
  const third = main.open(callback);
  state.trusted = false;
  approve(true);
  assert.equal(await third, false);
  assert.equal(await main.open(callback), false);
  assert.equal(questions.length, 3);
  assert.equal(calls.length, 0);
});

test('a handler failure cannot expose private error details to the caller', async t => {
  const { window, env } = setup(t);
  window.registerUriHandler({ handleUri() { throw Error('demo'); } });
  assert.equal(await env.openExternal(Uri.parse(callback)), false);
});
