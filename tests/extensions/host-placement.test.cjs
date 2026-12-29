'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { placeExtension, executable, workspaceLocation } = require('../../dist-electron/extensions/domain/host-placement.js');
const { effectiveActivationEvents } = require('../../dist-electron/extensions/domain/activation-events.js');
const { defaultExtensionCapabilities } = require('../../dist-electron/extensions/domain/extension-manifest.js');

const source = { id: 'test.worker', main: './node.js', browser: './browser.js',
  enabled: true, extensionKind: [], capabilities: defaultExtensionCapabilities() };
const environment = { workspace: '/w', trust: 'trusted', safeMode: false, worker: true, remote: false };
function route(extension, options) {
  const placement = placeExtension({ ...source, ...extension }, { ...environment, ...options });
  assert.ok(placement.reason);
  assert.equal(executable(placement), !!placement.entry);
  return placement;
}

test('local distingue main, browser, declarativas y preferencias explícitas', () => {
  assert.equal(route().target, 'node');
  assert.equal(route({ main: null }).target, 'web');
  assert.equal(route({ main: null }, { worker: false }).target, 'blocked');
  assert.equal(route({ main: null, browser: null }).target, 'declarative');
  assert.equal(route({ extensionKind: ['web', 'ui'] }).entry, './browser.js');
  assert.equal(route({ extensionKind: ['ui', 'web'] }).entry, './node.js');
  assert.equal(route({ extensionKind: ['workspace'] }).target, 'node');
  assert.equal(workspaceLocation(null), 'empty');
  assert.equal(workspaceLocation('D:\\proyecto'), 'local');
  assert.equal(workspaceLocation('file:///w'), 'local');
});

test('SSH exige autorización de proyecto y respeta el orden de ui y workspace sin activar Node por accidente', () => {
  const ssh = { workspace: 'ssh://equipo/home/user/proyecto' };
  const granted = { ...ssh, remote: true };
  assert.equal(route({}, ssh).target, 'web');
  assert.equal(route({ browser: null }, ssh).target, 'blocked');
  assert.equal(route({ browser: null, extensionKind: ['workspace', 'ui'] }, ssh).target, 'node');
  assert.equal(route({ extensionKind: ['workspace', 'ui'] }, granted).target, 'ssh');
  assert.equal(route({ extensionKind: ['ui', 'workspace'] }, granted).target, 'node');
  assert.equal(route({}, granted).target, 'ssh');
  assert.equal(route({ main: null }, granted).target, 'web');
  assert.equal(route({ enabled: false }, granted).target, 'blocked');
  assert.equal(route({}, { ...granted, safeMode: true }).target, 'blocked');
  const capabilities = defaultExtensionCapabilities();
  capabilities.untrustedWorkspaces.supported = 'supported';
  assert.equal(route({ capabilities, browser: null }, { ...granted, trust: 'restricted' }).target, 'blocked');
});

test('los permisos virtuales son independientes de la confianza y de SSH', () => {
  const capabilities = defaultExtensionCapabilities();
  capabilities.virtualWorkspaces.supported = 'unsupported';
  assert.equal(route({ capabilities }, { workspace: 'repo:/archivo' }).target, 'blocked');
  assert.equal(route({ capabilities }, { workspace: 'ssh://other/root', remote: true }).target, 'ssh');
  capabilities.virtualWorkspaces.supported = 'limited';
  assert.equal(route({ capabilities }, { workspace: 'memfs://demo/dir' }).limited, true);
  assert.equal(route({ main: null, capabilities }, { trust: 'restricted' }).target, 'blocked');
  capabilities.untrustedWorkspaces.supported = 'limited';
  assert.equal(route({ main: null, capabilities }, { trust: 'restricted' }).limited, true);
});

test('un bundle de navegador puede activarse por comandos sin declarar main', () => {
  const web = { main: null, browser: 'worker.js', commands: [{ command: 'test.web' }],
    activationEvents: [], languages: [{ id: 'abc' }] };
  assert.deepEqual(effectiveActivationEvents(web).sort(), ['onCommand:test.web', 'onLanguage:abc']);
  assert.deepEqual(effectiveActivationEvents({ ...web, browser: null }), []);
});
