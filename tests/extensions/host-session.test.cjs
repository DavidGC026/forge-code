const test = require('node:test');
const assert = require('node:assert/strict');
const { HostSession } = require('../../dist-electron/extensions/application/host-session.js');
const { effectiveActivationEvents, parseActivationEvent, matchesTrigger } = require('../../dist-electron/extensions/domain/activation-events.js');

function setup() {
  const state = { status: 'stopped', enabled: true, generation: 0 };
  const calls = [];
  const host = {
    state,
    async start() {
      calls.push('start');
      session.initializing();
      state.status = 'running';
      state.generation++;
      return state;
    },
    async stop() {
      calls.push('stop');
      await new Promise(resolve => setImmediate(resolve));
      state.status = 'stopped';
    },
    async restart() { calls.push('manual'); await this.stop(); return this.start(); },
  };
  const session = new HostSession(host, () => state.enabled, () => calls.push('invalidate'));
  return { calls, state, session, host };
}

test('a grant starts a dormant host, revocation invalidates before async shutdown', async () => {
  const { state, session, calls } = setup();
  state.enabled = false;
  await session.start();
  assert.deepEqual(calls, []);
  state.enabled = true;
  await session.refresh('trusted');
  assert.equal(session.current, true);
  assert.equal(state.status, 'running');
  state.enabled = false;
  const pending = session.refresh('revoked');
  assert.equal(session.current, false);
  await pending;
  assert.equal(state.status, 'stopped');
  assert.deepEqual(calls, ['invalidate', 'start', 'invalidate', 'stop']);
});

test('concurrent changes never spawn obsolete generations or clear a crash breaker', async () => {
  const { session, state, calls } = setup();
  await session.start();
  const first = session.refresh('one');
  await Promise.resolve();
  const second = session.refresh('two');
  const last = session.refresh('last');
  await Promise.all([first, second, last, session.settled()]);
  assert.equal(session.current, true);
  assert.equal(state.generation, 2);
  assert.equal(calls.filter(call => call === 'stop').length, 1);
  state.status = 'disabled';
  await session.refresh('installed');
  await session.start();
  assert.equal(state.status, 'disabled');
  await session.refresh('user clicked restart', true);
  assert.equal(state.status, 'running');
  assert.ok(calls.includes('manual'));
});

test('a failed handshake does not poison the next startup and shutdown wins over pending refreshes', async () => {
  const { session, host, state } = setup();
  const start = host.start;
  host.start = async () => { throw new Error('handshake'); };
  await assert.rejects(session.start(), /handshake/);
  host.start = start;
  await session.refresh('changed');
  assert.equal(state.status, 'running');
  await Promise.all([session.refresh('ignored'), session.stop('quit')]);
  assert.equal(state.status, 'stopped');
  assert.equal(state.generation, 1);
  assert.equal(session.current, false);
});

test('modern command and language contributions imply activation only with an entry point', () => {
  const record = { main: './index.js', activationEvents: ['onCommand:hello'],
    commands: [{ command: 'hello' }, { command: 'again' }], languages: [{ id: 'sql' }] };
  assert.deepEqual(effectiveActivationEvents(record), ['onCommand:hello', 'onCommand:again', 'onLanguage:sql']);
  assert.deepEqual(effectiveActivationEvents({ ...record, main: null, activationEvents: [] }), []);
  assert.ok(matchesTrigger(parseActivationEvent('onLanguage'), { kind: 'language', language: 'json' }));
});
