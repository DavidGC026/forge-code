'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { DebugService } = require('../../../dist-electron/extensions/application/debug-service.js');
const { HostDebug } = require('../../../dist-electron/extension-host/debug/host.js');
const { VscodeManifestReader } = require('../../../dist-electron/extensions/infrastructure/vscode-manifest-reader.js');
const { EventEmitter } = require('../../../dist-electron/extension-host/vscode-api/primitives.js');
const { DebugAdapterInlineImplementation } = require('../../../dist-electron/extension-host/vscode-api/debug-types.js');
const { adapter } = require('../../fixtures/extensions/host/debug/adapter.cjs');
const dir = path.resolve(__dirname, '../../fixtures/extensions/host/debug');
const spec = new VscodeManifestReader().read(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
const owner = spec.id, type = 'forge-ensayo';

/** Main process service and extension host joined without the transport. */
function setup(t, trusted = true, runTask, extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-debug-'));
  const program = path.join(root, 'tareas.txt');
  fs.writeFileSync(program, 'uno\ndos\ntres');
  const events = [];
  const state = { trusted, realpath: async file => file };
  const service = new DebugService({
    ...extra, runTask, trusted: () => state.trusted, changed() {}, workspace: () => root,
    authorise: (_, file) => state.realpath(file), realpath: file => state.realpath(file),
    file: async file => fs.existsSync(file),
    activate: async (id, event) => { events.push(event); assert.equal(id, owner); },
    send: async (id, query) => host.accept(id, query),
  });
  service.begin([spec]);
  const host = new HostDebug({ send: async (id, method, change) => {
    assert.equal(method, 'debug');
    return service.update(id, change);
  }, warn: assert.fail }, trusted ? root : null, { descriptor: () => ({ ...spec, dir }), file: () => program });
  const api = host.api(owner);
  const config = { type, request: 'launch', name: 'Perfil', program: '${file}', stopOnEntry: true };
  api.registerDebugConfigurationProvider(type, {
    provideDebugConfigurations: () => [config],
    resolveDebugConfiguration(_folder, cfg) { events.push('resolve'); return cfg; },
    resolveDebugConfigurationWithSubstitutedVariables(_folder, cfg) {
      events.push('resolved'); assert.equal(cfg.program, program); return cfg;
    },
  });
  api.registerDebugAdapterDescriptorFactory(type, {
    createDebugAdapterDescriptor(session, fallback) {
      if (session.configuration.external) return fallback;
      if (session.configuration.broken) throw new Error('Adaptador de ensayo no disponible');
      const emitter = new EventEmitter();
      return new DebugAdapterInlineImplementation({
        onDidSendMessage: emitter.event, handleMessage: adapter(packet => emitter.fire(packet)), dispose() { emitter.dispose(); },
      });
    },
  });
  api.registerDebugAdapterTrackerFactory('*', { createDebugAdapterTracker() {
    return { onWillReceiveMessage(m) { events.push(m.command); }, onExit() { events.push('exit'); } };
  } });
  api.onDidStartDebugSession(() => events.push('started'));
  api.onDidTerminateDebugSession(() => events.push('end'));
  api.onDidReceiveDebugSessionCustomEvent(event => events.push(event.event));
  const request = (action, data) => service.request({ action, ...data });
  t.after(() => { host.release(); fs.rmSync(root, { recursive: true, force: true }); });
  return { api, service, events, state, program, root, request, config, host };
}

const turn = () => new Promise(resolve => setImmediate(resolve));
async function settle(read) {
  for (let i = 0; i < 200 && !read(); i++) await delay(10);
  assert.ok(read());
}

module.exports = { dir, spec, owner, type, setup, settle, turn };
