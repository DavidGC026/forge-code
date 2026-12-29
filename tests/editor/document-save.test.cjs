'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const { saveDocument, saveRemoteDocument } = require('../../dist-electron/document-save.js');

function temp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-save-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  return path.join(root, "dos 'pruebas' con espacios.txt");
}
const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";
const run = async (_, command, input) => execFileSync('/bin/sh', ['-c', command], { input });

for (const remote of [false,true]) {
  test((remote ? 'SSH shell' : 'local') + ' compares against disk, including missing files and a second conflicting change', {
    skip: remote && process.platform === 'win32',
  }, async t => {
    const file = temp(t);
    const save = (text, base) => remote
      ? saveRemoteDocument({path: file, target:'test'},text,base,run,quote)
      : saveDocument(file,text,base);
    assert.deepEqual(await save('nuevo',''), {saved:false, disk:null});
    assert.deepEqual(await save('nuevo',null), {saved:true});
    assert.deepEqual(await save('nuevo','nuevo'), {saved:true});
    fs.writeFileSync(file, 'externo\n');
    assert.deepEqual(await save('editor','nuevo'), {saved:false, disk:'externo\n'});
    assert.equal(fs.readFileSync(file,'utf8'), 'externo\n');
    fs.writeFileSync(file,'modificado de nuevo');
    assert.deepEqual(await save('editor','externo\n'), {saved:false, disk:'modificado de nuevo'});
    const body = 'México ☕\n'.repeat(16000);
    assert.deepEqual(await save(body,'modificado de nuevo'),{saved:true});
    assert.equal(fs.readFileSync(file,'utf8'),body);
    assert.deepEqual(await save('',body),{saved:true});
    assert.equal(fs.readFileSync(file,'utf8'),'');
    assert.equal(fs.readdirSync(path.dirname(file)).length,1);
  });
}

test('local saves keep symlinks, executable mode and hard links', {skip:process.platform === 'win32'}, t => {
  const file = temp(t);
  fs.writeFileSync(file,'one');
  fs.chmodSync(file,0o750);
  fs.symlinkSync(file,file+'.link');
  assert.equal(saveDocument(file+'.link','two','one').saved,true);
  assert.ok(fs.lstatSync(file+'.link').isSymbolicLink());
  assert.equal(fs.statSync(file).mode & 0o777,0o750);
  fs.linkSync(file,file+'.hard');
  assert.equal(saveDocument(file,'three','two').saved,true);
  assert.equal(fs.readFileSync(file+'.hard','utf8'),'three');
});

test('an invalid UTF-8 source is never silently re-encoded', t => {
  const file=temp(t);
  const bytes=Buffer.from([0x80,0x81]);
  fs.writeFileSync(file, bytes);
  assert.throws(()=>saveDocument(file,'replacement',bytes.toString()), /UTF-8/);
  assert.deepEqual(fs.readFileSync(file),bytes);
});
