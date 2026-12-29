'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { javaDefaults } = require('../../dist-electron/extensions/infrastructure/java-defaults.js');
const { ConfigurationService } = require('../../dist-electron/extensions/application/configuration-service.js');

const flag = 'java.jdt.ls.appcds.enabled', home = 'java.jdt.ls.java.home';
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-java-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const jdk = version => {
    const dir = path.join(root, String(version));
    fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'release'), 'JAVA_VERSION="' + version + '.0.1"\n');
    fs.writeFileSync(path.join(dir, 'bin', process.platform === 'win32' ? 'java.exe' : 'java'), 'do not run');
    return dir;
  };
  const current = jdk(27), old = jdk(21);
  const state = { trusted: true, user: {}, workspace: {}, defaults: {} };
  const options = {
    records: () => [{ id: 'redhat.java', configurationDefaults: state.defaults, configuration: [
      { key: flag, default: 'auto', enum: ['auto', 'on', 'off'], type: 'string' },
      { key: home, type: 'string' },
    ] }],
    userStore: { read: () => state.user, write: () => assert.fail('No user configuration writes') },
    workspaceStore: () => ({ read: () => state.workspace, write: () => assert.fail('No project configuration writes') }),
    runtimeDefaults: javaDefaults(() => state.trusted, { PATH: path.join(current, 'bin') }),
  };
  return { state, service: new ConfigurationService(options), old, current, root };
}

test('Java 27 from PATH disables the incompatible archive only for an implicit default', t => {
  const { service, state, old, current } = setup(t);
  assert.equal(service.get(flag), 'off');
  assert.deepEqual(state.user, {});
  state.user[home] = old;
  assert.equal(service.get(flag), 'auto');
  state.workspace[home] = current;
  assert.equal(service.get(flag), 'off');
  state.defaults[flag] = 'auto';
  assert.equal(service.get(flag), 'auto');
  state.user[flag] = 'on';
  assert.equal(service.get(flag), 'on');
  state.workspace[flag] = 'auto';
  assert.equal(service.get(flag), 'auto');
});

test('restricted projects and unknown JDK installations leave archive settings intact', t => {
  const { service, state, root } = setup(t);
  state.trusted = false;
  assert.equal(service.get(flag), 'auto');
  state.trusted = true;
  state.workspace[home] = root;
  assert.equal(service.get(flag), 'auto');
  state.workspace[home] = '../unresolved';
  assert.equal(service.get(flag), 'auto');
});
