'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { HostAuthentication } = require('../../dist-electron/extension-host/authentication.js');
const { currentExtension } = require('../../dist-electron/extension-host/owner.js');
const { EventEmitter } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { AuthenticationService } = require('../../dist-electron/extensions/application/authentication-service.js');
const { VscodeManifestReader } = require('../../dist-electron/extensions/infrastructure/vscode-manifest-reader.js');
const { decodeInstalledExtensionRecord } = require('../../dist-electron/extensions/infrastructure/json-extension-registry.js');
const { effectiveActivationEvents, parseActivationEvent } = require('../../dist-electron/extensions/domain/activation-events.js');
const { authScopes } = require('../../dist-electron/extensions/domain/authentication.js');
const provider = 'test.accounts', client = 'test.client', other = 'test.other', id = 'test-fixture';
const declaration = { id, label: 'Test' };
const records = [{ id: provider, authentication: [declaration] }, { id: client }, { id: other }];
const create = (n, scopes = ['leer']) => ({
  id: 'internal-' + n, account: { id: 'account-' + n, label: 'Demo ' + n }, accessToken: 'fixture-' + n, scopes,
});

function setup(t) {
  const log = [], dialogs = [], activated = [], calls = [];
  const accounts = [create(1), create(2)];
  const emitter = new EventEmitter();
  const state = { trusted: true, choose: () => 0 };
  const manager = new AuthenticationService({
    trusted: () => state.trusted,
    changed: () => {},
    activate: async (who, reason) => { activated.push([who, reason]); register(); },
    choose: async (...args) => { dialogs.push(args); return state.choose(); },
    manage: (who, request) => host.manage(who, request),
  });
  const host = new HostAuthentication({
    send: async (who, method, payload) => {
      log.push([who, method, payload]);
      if (method === 'auth.register') return manager.register(who, payload);
      if (method === 'auth.resolve') return manager.resolve(who, payload.id);
      if (method === 'auth.choose') return manager.choose(who, payload);
      assert.fail(method);
    },
    warn: assert.fail,
  });
  const api = host.api(client), peer = host.api(other);
  const adapter = {
    onDidChangeSessions: emitter.event,
    getSessions: async () => { calls.push(currentExtension()); return accounts; },
    createSession: async scopes => {
      calls.push(currentExtension());
      const item = create(accounts.length + 1, scopes);
      accounts.push(item);
      emitter.fire({ added: [item] });
      return item;
    },
    removeSession: async key => {
      calls.push(currentExtension());
      const removed = accounts.splice(accounts.findIndex(s => s.id === key), 1);
      emitter.fire({ removed });
    },
  };
  const register = () => host.api(provider).registerAuthenticationProvider(id, 'Test', adapter, { supportsMultipleAccounts: true });
  manager.begin(records);
  t.after(() => host.release());
  const request = (options, scopes = ['leer'], requester = api) => requester.getSession(id, scopes, options);
  return { manager, host, api, peer, accounts, adapter, state, emitter, register, calls, log, request, dialogs, activated };
}

test('authentication contributions persist, activate implicitly and reject control characters in scopes', () => {
  const manifest = new VscodeManifestReader().read(JSON.stringify({
    publisher: 'test', name: 'accounts', version: '1.0.0', main: './extension.js',
    contributes: { authentication: [declaration, { id, label: 'Repeated' }, { id: 'bad id', label: 'Test' }] },
  }));
  const decoded = decodeInstalledExtensionRecord(provider, { ...manifest, dir: '/fixture' });
  assert.deepEqual(decoded.authentication, [declaration]);
  const event = 'onAuthenticationRequest:' + id;
  assert.ok(effectiveActivationEvents(decoded).includes(event));
  assert.deepEqual(parseActivationEvent(event), { kind: 'authentication', provider: id });
  assert.equal(authScopes(['a\nb']), null);
  assert.equal(authScopes(['one\u202Etwo']), null);
  assert.deepEqual(authScopes(['b', 'a', 'b']), ['a', 'b']);
});

test('silent resolution activates only the provider and never returns an unapproved session', async t => {
  const { state, request, activated, peer, dialogs, calls, log, manager } = setup(t);
  const silent = { silent: true };
  assert.equal(await request(silent), undefined);
  assert.deepEqual(activated, [[provider, 'onAuthenticationRequest:' + id]]);
  assert.equal(dialogs.length, 0);
  state.choose = () => -1;
  await assert.rejects(request(), /autorizó/);
  assert.equal(await request(silent), undefined);
  state.choose = () => 1;
  const granted = await request();
  assert.deepEqual(granted, create(2));
  granted.scopes.push('modificar');
  granted.account.label = 'Cambio local';
  assert.deepEqual(await request(silent), create(2));
  assert.equal(await request(silent, ['leer'], peer), undefined);
  assert.equal(await request(silent, ['leer', 'otra']), undefined);
  assert.deepEqual([...new Set(calls)], [provider]);
  assert.match(dialogs[1][1], /test.client.*test.accounts/);
  assert.doesNotMatch(JSON.stringify([log, dialogs, manager.snapshot()]), /internal-|fixture-2|accessToken|account-2/);
});

test('creation, changes, forgetting and sign-out use provider identity and invalidate the appropriate grants', async t => {
  const { api, request, manager, state, accounts, emitter, dialogs, calls } = setup(t);
  const changed = [];
  api.onDidChangeSessions(event => changed.push([currentExtension(), event]));
  const silent = { silent: true };
  assert.equal(await request(undefined, ['new']), undefined);
  assert.deepEqual(await request({ createIfNone: true }, ['new']), create(3, ['new']));
  assert.deepEqual(changed, [[client, { provider: declaration }]]);
  assert.deepEqual(await request(silent, ['new']), create(3, ['new']));
  const key = manager.snapshot().providers[0].key;
  assert.equal(await manager.manage({ action: 'forget', key }), true);
  assert.equal(await request(silent, ['new']), undefined);
  await request();
  emitter.fire({ changed: [accounts[0]] });
  assert.equal(await request(silent), undefined);
  await request();
  assert.equal(await request({ clearSessionPreference: true, silent: true }), undefined);
  assert.deepEqual(await request({ forceNewSession: { detail: 'Acceso adicional' } }), create(4));
  assert.match(dialogs.at(-1)[1], /Acceso adicional/);
  state.choose = () => 2;
  assert.equal(await manager.manage({ action: 'signOut', key }), true);
  assert.deepEqual(accounts.map(s => s.account.label), ['Demo 1', 'Demo 2', 'Demo 4']);
  assert.deepEqual(await request(silent), create(4));
  assert.deepEqual([...new Set(calls)], [provider]);
});

test('grant prompts cannot outlive a session event, caller, host generation or trust decision', async t => {
  for (const change of ['session', 'requester', 'provider', 'generation', 'trust']) {
    const { emitter, accounts, state, manager, request, host } = setup(t);
    state.choose = () => {
      if (change === 'session') emitter.fire({ removed: [accounts[0]] });
      if (change === 'requester') host.release(client);
      if (change === 'provider') host.release(provider);
      if (change === 'generation') manager.begin(records);
      if (change === 'trust') state.trusted = false;
      return 0;
    };
    await assert.rejects(request(), /autorizó/);
  }
});

test('session scope mismatches, duplicate providers, untrusted and ambiguous registrations are denied', async t => {
  const { adapter, manager, request, register, state, accounts } = setup(t);
  const item = register();
  assert.throws(register, /duplicado/);
  await assert.rejects(request({ silent: true, createIfNone: true }));
  await assert.rejects(request({ silent: true, forceNewSession: true }));
  adapter.createSession = async () => create(1, ['leer', 'extra']);
  await assert.rejects(request({ forceNewSession: true }), /autorizó/);
  adapter.getSessions = async () => { throw Error(accounts[0].accessToken); };
  await assert.rejects(request(), error => !error.message.includes('fixture-1'));
  item.dispose();
  const data = { ...declaration, registration: 7, register: true };
  assert.equal(manager.register(other, data), false);
  manager.begin([...records, { id: 'test.copy', authentication: [declaration] }]);
  assert.equal(manager.register(provider, data), false);
  manager.begin(records);
  state.trusted = false;
  assert.equal(manager.register(provider, data), false);
  assert.equal(await manager.resolve(client, id), null);
});
