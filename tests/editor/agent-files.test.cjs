'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { previewFile, leerArchivo, escribirArchivo } = require('../../dist-electron/workspaces/agent-files.js');
const { snapshotFolder, collectInitContext, buscarEnProyecto } = require('../../dist-electron/agent-tools.js');
const { ChatStreams } = require('../../dist-electron/ai/streams.js');

function project(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-agent-'));
  t.after(() => fs.rmSync(base,{force:true,recursive:true}));
  const root = path.join(base,'proyecto');
  fs.mkdirSync(root);
  return {root, base};
}

test('reviewed writes distinguish empty, absent and externally changed content', t => {
  const {root} = project(t);
  const rel = 'src/á.txt', target = path.join(root,rel);
  assert.deepEqual(previewFile(root,rel), {path:target, before:null});
  assert.throws(() => escribirArchivo(root,rel,'a'), /revisada/);
  assert.equal(fs.existsSync(path.dirname(target)),false);
  assert.equal(escribirArchivo(root,rel,'',null).existed,false);
  assert.equal(previewFile(root,rel).before,'');
  assert.throws(() => escribirArchivo(root,rel,'a',null), /cambió/);
  assert.equal(escribirArchivo(root,rel,'á','').bytes,2);
  const seen = previewFile(root,rel);
  fs.writeFileSync(target,'externo');
  assert.throws(() => escribirArchivo(root,rel,'propuesta',seen.before),/cambió/);
  assert.equal(leerArchivo(root,target).content,'externo');
  fs.unlinkSync(target);
  assert.throws(() => escribirArchivo(root,rel,'propuesta',seen.before),/cambió/);
  assert.equal(fs.existsSync(target),false);
});

test('agent context excludes sensitive files and rejects links, non-local paths and binary text', t => {
  const {root,base} = project(t);
  for (const name of ['.env','.env.local','id_ed25519','tls.key','visible.ts']) {
    fs.writeFileSync(path.join(root,name),'valor de prueba');
  }
  const out = path.join(base,'exterior');
  fs.writeFileSync(out,'original');
  fs.symlinkSync(base,path.join(root,'enlace'),'dir');
  fs.linkSync(out,path.join(root,'alias.txt'));
  fs.writeFileSync(path.join(root,'binary'), Buffer.from([0,250]));
  assert.throws(() => snapshotFolder(root,base));
  assert.throws(() => previewFile('ssh://fixture/work','a.ts'));
  for (const file of ['../exterior','enlace/exterior','alias.txt','binary','.git/info','.forge/history.json','.env','.env.local','id_ed25519']) {
    assert.throws(() => previewFile(root,file));
    assert.throws(() => escribirArchivo(root,file,'otro',null));
  }
  assert.equal(fs.readFileSync(out,'utf8'),'original');
  assert.deepEqual(snapshotFolder(root,root).filter(f => f.content.includes('valor')).map(f => f.relPath),['visible.ts']);
  assert.equal(collectInitContext(root).tree.includes('.env'),false);
  assert.deepEqual(buscarEnProyecto(root,'valor').matches.map(m => path.basename(m.path)),['visible.ts']);
});

const request = {provider:'anthropic',model:'fixture',streamId:'same',messages:[{role:'user',content:'hola'}]};

function client(timeout, provider) {
  const messages = [], callbacks = [];
  const streams = new ChatStreams({isDestroyed:()=>false,send:(_key,event) => messages.push(event)},
    () => 'fixture', provider ?? (opts => {
      const call = {handlers:opts.handlers,aborted:false};
      callbacks.push(call);
      return {abort(){call.aborted=true;}};
    }),timeout);
  return {streams, messages, callbacks};
}

test('owner-scoped streams discard late chunks, errors and completions after stop or reuse', t => {
  const a=client(), b=client();
  t.after(()=>{a.streams.close(); b.streams.close();});
  a.streams.start(request);
  b.streams.start(request);
  assert.throws(() => a.streams.start(request),/inválido/);
  a.callbacks[0].handlers.onDelta('a');
  a.streams.stop('same');
  assert.ok(a.callbacks[0].aborted);
  assert.ok(!b.callbacks[0].aborted);
  a.streams.start(request);
  a.callbacks[0].handlers.onError(new Error('old'));
  a.callbacks[0].handlers.onDelta('tardío');
  a.callbacks[1].handlers.onDone();
  b.callbacks[0].handlers.onDelta('b');
  b.streams.close();
  b.callbacks[0].handlers.onDone();
  assert.deepEqual(a.messages,[{event:'delta',data:'a'},{event:'done',data:null}]);
  assert.deepEqual(b.messages,[{event:'delta',data:'b'}]);
  assert.ok(b.callbacks[0].aborted);
});

test('synchronous errors and stalled responses release their streams', async () => {
  const early=client(1000, ({handlers})=>{ handlers.onError(new Error('early'));return {abort(){}}; });
  for(let i=0;i<10;i++) early.streams.start(request);
  assert.equal(early.messages.length,10);
  const slow=client(10);
  slow.streams.start(request);
  await new Promise(resolve => setTimeout(resolve,25));
  assert.equal(slow.callbacks[0].aborted,true);
  assert.equal(slow.messages[0].event,'error');
  assert.throws(() => slow.streams.start({...request,messages:[{role:'tool',content:{}}]}));
});
