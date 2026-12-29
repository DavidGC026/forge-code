'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ExtensionHealth, IncidentHistory } = require('../../dist-electron/extensions/application/extension-health.js');
const { healthReport } = require('../../dist-electron/extensions/application/health-report.js');

const owner = { id: 'forge-tests.test', version: '1.0.0' };
const state = (status, generation = 1, lastError = null) => ({
  type: 'state', state: { generation, status, lastError, restartsInWindow: 0 },
});
const notification = (api, id = owner.id, generation = 1) => ({
  type: 'notification', generation, envelope: {
    method: 'diagnostics.unsupportedApi', extensionId: id, payload: { api, extensionId: id }, gen: generation,
  },
});
const logs = (values, id = owner.id) => ({
  type: 'logs', generation: 1, entries: values.map(message => ({ extensionId: id, level: 'error', at: 12, message })),
});
function history(opts = {}) {
  const health = new ExtensionHealth({ read: () => [], write() {}, changed() {}, now: () => 111, ...opts });
  health.observe(state('starting'));
  health.begin([owner]);
  health.observe(state('running'));
  return health;
}

test('el diagnóstico cuenta llamadas por versión, con generación y propietario verificables', () => {
  const h = history();
  const mismatched = notification('window.registerTerminalLinkProvider');
  mismatched.envelope.payload.extensionId = 'unregistered.owner';
  for (const n of [mismatched, notification('abc', 'unknown.owner'), notification('test', owner.id, 0), notification('/path'),
    notification('invalid name'), notification('x'.repeat(200)), notification(null)]) h.observe(n);
  assert.deepEqual(h.snapshot().entries, []);
  h.observe(notification('window.registerTerminalLinkProvider'));
  h.observe(notification('window.registerTerminalLinkProvider'));
  h.observe({ type: 'request-timeout', extensionId: owner.id, generation: 1 });
  const entry = h.snapshot().entries[0];
  assert.equal(entry.timeouts, 1);
  assert.deepEqual(entry.missing, [{ api: 'window.registerTerminalLinkProvider', calls: 2 }]);
  entry.missing[0].calls++;
  h.observe(state('stopped'));
  h.observe(notification('ignored'));
  assert.equal(h.snapshot().entries[0].missing[0].calls, 2);
  h.observe(state('starting', 2));
  h.begin([{ ...owner, version: '2.0.0' }]);
  assert.deepEqual(h.snapshot().entries, []);
});

test('el historial distingue fallos compartidos y aislados, y omite el texto al persistir', () => {
  let saved;
  const h = history({ write: value => { saved = value; } });
  h.observe({ type: 'separate-error', generation: 1, extensionId: owner.id, message: 'PRIVATE' });
  h.observe({ type: 'separate-error', generation: 1, extensionId: 'unknown.test', message: 'PRIVATE' });
  h.observe(state('restarting', 1, { code: 'UNKNOWN', message: 'PRIVATE' }));
  h.observe(state('starting', 2));
  h.observe(state('disabled', 2, { code: 'UNKNOWN', message: 'PRIVATE' }));
  h.observe(state('stopped', 2, { code: 'UNKNOWN', message: 'PRIVATE' }));
  assert.deepEqual(saved.map(i => i.kind), ['isolated', 'restart', 'disabled']);
  assert.equal(saved[0].id, owner.id);
  assert.equal(saved[1].id, undefined);
  assert.doesNotMatch(JSON.stringify(saved), /PRIVATE/);
  const restored = history({ read: () => [...saved, {}, null, { ...saved[0], id: '../other' }] });
  assert.deepEqual(restored.snapshot().incidents, saved);
  h.clear();
  assert.deepEqual(saved, []);
});

test('se acotan sesiones ruidosas y se toleran fallos de escritura de historial', () => {
  const h = history({ write() { throw Error('disco lleno'); } });
  for (let i = 0; i < 95; i++) h.observe(notification('window.test' + i));
  h.observe(logs(Array(400).fill('z'.repeat(900))));
  h.observe(logs(['password=PRIVATE', 'oauth token PRIVATE', 'visible']));
  const data = h.snapshot();
  assert.equal(data.entries[0].missing.length, 64);
  assert.equal(data.entries[0].omitted, 31);
  assert.equal(data.logs.length, 200);
  assert.equal(data.logs[0].message.length, 768);
  assert.doesNotMatch(JSON.stringify(data.logs), /PRIVATE/);
  for (let i = 2; i < 50; i++) {
    h.observe(state('starting', i));
    h.observe(state('stopped', i, { code: 'START', message: 'PRIVATE' }));
  }
  const result = h.snapshot();
  assert.equal(result.incidents.length, 32);
  assert.ok(result.persistenceFailed);
  assert.equal(result.incidents[0].kind, 'start-failed');
  assert.equal(result.incidents.at(-1).generation, 49);
});

test('la exportación de una extensión contiene métricas sin texto libre ni identificadores de otras extensiones', () => {
  const h = history();
  h.observe(notification('window.PRIVATE'));
  h.observe(logs(['PRIVATE']));
  const local = { ...owner, enabled: true, displayName: 'PRIVATE', placement: { target: 'node', entry: '/PRIVATE' },
    compatibility: { supportedContributions: ['PRIVATE'], pendingContributions: [], blockers: [] } };
  const context = { forgeVersion: '1.0.0', host: state('running', 1, { message: 'PRIVATE' }).state, safeMode: false,
    installed: [local, { ...local, id: 'other.test' }], activation: {
      metrics: [{ id: owner.id, durationMs: 12, reason: 'PRIVATE' }],
      failures: [{ id: owner.id, message: 'PRIVATE' }],
    } };
  const memory = { workingSetKiB: 1890, at: 1234, cpuPercent: 1.2, pid: 123, other: 'PRIVATE' };
  h.record({ id: owner.id, generation: 1, area: 'debug', completed: true });
  const summary = healthReport(h.snapshot(), context, owner.id, memory);
  assert.equal(summary.host.localProcess, undefined);
  assert.deepEqual(summary.packages[0].activity, [{ area: 'debug', completed: 1, failed: 0 }]);
  assert.equal(summary.packages[0].verdict, 'limited');
  const all = healthReport(h.snapshot(), context, undefined, memory);
  assert.deepEqual(all.host.localProcess, { workingSetKiB: 1890, at: 1234, cpuPercent: 1.2 });
  assert.equal(summary.packages.length, 1);
  assert.equal(summary.packages[0].unsupportedCalls, 1);
  assert.equal(summary.packages[0].lastActivationMs, 12);
  assert.equal(summary.packages[0].activationFailures, 1);
  assert.equal(summary.packages[0].errorRecords, 1);
  assert.doesNotMatch(JSON.stringify(summary), /PRIVATE|other.test/);
  assert.throws(() => healthReport(h.snapshot(), context, 'gone.extension'));
  assert.equal(healthReport(h.snapshot(), context).packages.length, 2);
});

test('dos ventanas comparten los incidentes y conservan registros independientes', () => {
  let saved = [];
  const ports = { read: () => saved, write: value => { saved = value; }, changed() {} };
  const incidents = new IncidentHistory(ports);
  const first = new ExtensionHealth(ports, incidents), second = new ExtensionHealth(ports, incidents);
  for (const current of [first, second]) {
    current.observe(state('starting'));
    current.begin([owner]);
    current.observe(state('running'));
  }
  first.observe(logs(['solo primera']));
  first.observe(state('restarting'));
  second.observe(state('disabled'));
  assert.deepEqual(saved.map(item => item.kind), ['restart', 'disabled']);
  assert.deepEqual(first.snapshot().incidents, saved);
  assert.deepEqual(second.snapshot().logs, []);
  second.clear();
  assert.deepEqual(first.snapshot().incidents, []);
  assert.equal(first.snapshot().logs[0].message, 'solo primera');
});

test('la evidencia operativa separa generaciones, propietarios y fallos sin datos de solicitudes', () => {
  const h = history();
  const result = { id: owner.id, generation: 1, area: 'commands', completed: true, args: ['PRIVATE'] };
  h.record({ ...result, generation: 2 });
  h.record({ ...result, id: 'unknown.test' });
  assert.deepEqual(h.snapshot().activity, []);
  h.record(result);
  h.record({ ...result, completed: false });
  h.record({ ...result, area: 'language' });
  const sample = h.snapshot();
  assert.deepEqual(sample.activity[0].areas, [
    { area: 'commands', completed: 1, failed: 1 }, { area: 'language', completed: 1, failed: 0 },
  ]);
  sample.activity[0].areas[0].completed++;
  assert.equal(h.snapshot().activity[0].areas[0].completed, 1);
  assert.doesNotMatch(JSON.stringify(sample), /PRIVATE/);
  h.observe(state('starting', 2));
  h.record(result);
  assert.deepEqual(h.snapshot().activity, []);
  h.begin([owner]);
  h.record({ ...result, generation: 2 });
  assert.equal(h.snapshot().activity.length, 1);
  assert.deepEqual(h.clear().activity, []);
});

test('el veredicto distingue una activación sin uso y una solicitud atendida', () => {
  const { activityArea, runtimeVerdict } = require('../../dist-electron/extensions/domain/runtime-evidence.js');
  assert.equal(activityArea('features.event', { name: 'webviews', payload: ['PRIVATE'] }), 'webviews');
  assert.equal(activityArea('features.event', { name: '__proto__' }), undefined);
  assert.equal(activityArea('documents.sync'), undefined);
  const base = { enabled: true, target: 'node', areas: [] };
  assert.equal(runtimeVerdict(base), 'waiting');
  assert.equal(runtimeVerdict({ ...base, active: true }), 'activated');
  const tested = { ...base, areas: [{ area: 'commands', completed: 2, failed: 0 }] };
  assert.equal(runtimeVerdict(tested), 'responded');
  assert.equal(runtimeVerdict({ ...tested, incidents: true }), 'limited');
  assert.equal(runtimeVerdict({ ...tested, failed: true }), 'failed');
  assert.equal(runtimeVerdict({ ...tested, enabled: false }), 'disabled');
  assert.equal(runtimeVerdict({ ...tested, target: 'blocked' }), 'blocked');
  assert.equal(runtimeVerdict({ ...tested, stopped: true }), 'stopped');
});

test('las métricas se comparten entre consultas pero no revelan otros procesos ni reciclan CPU tras un reinicio', () => {
  const { HostMetrics } = require('../../dist-electron/extensions/application/host-metrics.js');
  let now = 10, calls = 0, started = 5;
  const metrics = new HostMetrics(() => {
    calls++;
    return ['Utility', 'Utility', 'Renderer'].map((type, index) => ({
      type, pid: 11 + index, creationTime: started, memory: { workingSetSize: 12345 + index },
      cpu: { percentCPUUsage: 4.54 + index }, name: 'PRIVATE',
    }));
  }, () => now);
  assert.equal(metrics.sample(), null);
  assert.equal(calls, 0);
  assert.deepEqual(metrics.sample(11), { at: now, workingSetKiB: 12345, cpuPercent: null });
  assert.equal(metrics.sample(12).workingSetKiB, 12346);
  assert.equal(metrics.sample(13), null);
  assert.equal(calls, 1);
  now += 2000;
  assert.equal(metrics.sample(11).cpuPercent, 4.5);
  assert.equal(calls, 2);
  started++;
  now += 2000;
  assert.equal(metrics.sample(11).cpuPercent, null);
  now += 11000;
  assert.equal(metrics.sample(11).cpuPercent, null);
  assert.equal(new HostMetrics(() => { throw Error('unavailable'); }).sample(11), null);
});
