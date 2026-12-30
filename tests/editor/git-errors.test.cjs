'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { gitPull, gitPush } = require('../../dist-electron/git.js');

/** Replace git with a script which only knows the upstream branch and fails
 * remote operations with the given text, whatever the system language is. */
function failing(t, message) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-git-'));
  fs.writeFileSync(path.join(dir, 'message'), message + '\n');
  fs.writeFileSync(path.join(dir, 'git'), [
    '#!/bin/sh',
    'case "$*" in',
    '  *upstream*) echo origin/main ;;',
    '  *push|*pull*) /bin/cat "$FORGE_TEST_GIT/message" >&2; exit 128 ;;',
    '  *) exit 1 ;;',
    'esac', '',
  ].join('\n'), { mode: 0o755 });
  const { PATH } = process.env;
  Object.assign(process.env, { PATH: dir, FORGE_TEST_GIT: dir });
  t.after(() => {
    process.env.PATH = PATH;
    delete process.env.FORGE_TEST_GIT;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}
const skip = process.platform === 'win32' && 'El sustituto de git es un script de sh';

for (const message of [
  "fatal: Authentication failed for 'https://example.com/r.git/'",
  "fatal: Autenticación falló para 'https://example.com/r.git/'",
  "fatal: could not read Username for 'https://example.com': terminal prompts disabled",
  'git@example.com: Permission denied (publickey).',
]) {
  test('sign-in advice keeps the original error · ' + message, { skip }, async t => {
    const dir = failing(t, message);
    for (const run of [gitPush, gitPull]) await assert.rejects(run(dir), error => {
      assert.match(error.message, /^Git no pudo autenticarse con el remoto/);
      assert.ok(error.message.endsWith(message));
      return true;
    });
  });
}

for (const message of [
  'fatal: Not possible to fast-forward, aborting.',
  'fatal: No es posible hacer fast-forward, abortando.',
]) {
  test('diverged branches are explained on pull · ' + message, { skip }, async t => {
    await assert.rejects(gitPull(failing(t, message)), /Las ramas local y remota divergieron/);
  });
}

test('other remote errors are shown without sign-in advice', { skip }, async t => {
  const message = 'fatal: no se pudo encontrar el repositorio';
  const dir = failing(t, message);
  await assert.rejects(gitPush(dir), { message });
  await assert.rejects(gitPull(dir), { message });
});
