'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildRemoteWorkspaceUri: build, parseRemoteWorkspaceUri: parse, eligibleRemoteFolder, sshTarget } =
  require('../../dist-electron/extensions/domain/ssh-workspace.js');
const { WorkspaceTrustService } = require('../../dist-electron/extensions/application/workspace-trust-service.js');
const { RemotePermissions } = require('../../dist-electron/extensions/application/remote-permissions.js');
const { ExtensionFileSystem } = require('../../dist-electron/extensions/application/extension-file-system.js');

const workspace = build('dev@forge-1', '/datos/área % uno');
const extension = { id: 'demo.ext', version: '1.0.0', main: 'extension.js', enabled: true, sha256: 'revision', dir: '/ext' };

test('un destino SSH ocupa un solo argumento y los nombres se decodifican una vez', () => {
  for (const target of ['dev@forge-1', 'personal', '127.0.0.1', '::1', 'user@fe80::1%enp1s0']) {
    const path = '/proyecto Á/parte %20 # 1?/informe.txt ';
    assert.deepEqual(parse(build(target, path)), { target, path });
    assert.equal(eligibleRemoteFolder(build(target, path)), true);
  }
  for (const target of ['-x', 'user@-option', 'a\nb', 'a b', 'a/b', '', 'u@u@h', 'a\\b', 'x\u0000']) {
    assert.throws(() => sshTarget(target));
    assert.throws(() => parse('ssh://' + encodeURIComponent(target) + '/a'));
  }
  for (const path of ['/a/../b', '/a//b', '/a/./b', '/project\n', '/\u202efoo'])
    assert.equal(eligibleRemoteFolder(build('local', path)), false);
  assert.throws(() => build('local', 'rel'));
  assert.equal(eligibleRemoteFolder('ssh://local/%'), false);
});

test('la confianza SSH se limita a la sesión, carpeta y usuario exactos y jamás se hereda del disco', () => {
  const remote = new RemotePermissions();
  let active = workspace;
  const store = {
    read: () => [{ workspace, trusted: true }, { workspace: '/datos', trusted: true }],
    write: () => assert.fail('no se debe guardar una decisión SSH'),
  };
  const service = new WorkspaceTrustService({ remote, workspace: () => active, store });
  const events = [];
  service.onDidChange(status => events.push(status.state));
  assert.equal(service.status().canGrant, true);
  assert.equal(service.isTrusted(), false);
  service.grant();
  assert.equal(service.isTrusted(), true);
  for (active of [workspace + '/nested', workspace.replace('dev', 'root'), 'ssh://other/datos'])
    assert.equal(service.status().state, 'restricted');
  active = workspace;
  assert.equal(new WorkspaceTrustService({ remote: new RemotePermissions(), workspace: () => active, store }).isTrusted(), false);
  service.revoke();
  assert.equal(service.status().decided, true);
  assert.deepEqual(events, ['trusted', 'restricted']);
  remote.clear();
  assert.equal(service.status().decided, false);
});

test('copiar una extensión exige otra autorización vinculada a la versión y al paquete', () => {
  const remote = new RemotePermissions();
  assert.throws(() => remote.authorize(workspace, extension, 'f'.repeat(64)));
  remote.decide(workspace, true);
  assert.equal(remote.allowed(workspace, extension), false);
  remote.authorize(workspace, extension, 'f'.repeat(64));
  assert.equal(remote.allowed(workspace, extension), true);
  assert.equal(remote.allowed(workspace + '/sub', extension), false);
  for (const patch of [{ id: 'other' }, { main: null }, { enabled: false }, { dir: '/new' }, { version: '2' }, { sha256: 'new' }])
    assert.equal(remote.allowed(workspace, { ...extension, ...patch }), false);
  remote.forget(extension.id);
  assert.equal(remote.allowed(workspace, extension), false);
  remote.authorize(workspace, extension, 'f'.repeat(64));
  remote.decide(workspace, false);
  remote.decide(workspace, true);
  assert.equal(remote.allowed(workspace, extension), false);
});

test('se rechaza un equipo ajeno antes de intentar resolver una ruta', async () => {
  const paths = [];
  const service = new ExtensionFileSystem({
    fs: { realpath: async uri => { paths.push(uri); return uri; } },
    scopesFor: () => ({ workspace, extensionDir: '/ext', storagePaths: [] }),
  });
  await assert.rejects(service.authorise('test', 'ssh://other/data', 'read'), { code: 'NoPermissions' });
  assert.deepEqual(paths, []);
  assert.equal(await service.authorise('test', workspace + '/a', 'read'), workspace + '/a');
  assert.deepEqual(paths, [workspace + '/a', workspace]);
});
