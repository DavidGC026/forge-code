'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {EventEmitter} = require('node:events');
const {PassThrough} = require('node:stream');
const {ContentLengthReader,frameMessage} = require('../../dist-electron/protocol/content-length.js');
const {LspConnection} = require('../../dist-electron/lsp/connection.js');
const {LspManager} = require('../../dist-electron/lsp-manager.js');

function server({manual=false, hold=false}={}) {
  const child = Object.assign(new EventEmitter(), {
    stdin:new PassThrough(), stdout:new PassThrough(), stderr:new PassThrough(), packets:[], signals:[],
    kill(signal) { this.signals.push(signal); return true; },
    send(message) { this.stdout.write(frameMessage({jsonrpc:'2.0',...message},1048576,'test')); },
  });
  const reader = new ContentLengthReader(packet => {
    child.packets.push(packet);
    if (packet.method === 'initialize' && !manual) child.send({id:packet.id,result:{capabilities:{}}});
    if (packet.method === 'shutdown' && !hold) child.send({id:packet.id,result:null});
    if (packet.method === 'exit') child.emit('exit',0,null);
  }, 1048576, 'test');
  child.stdin.on('data', data => reader.push(data));
  return child;
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('shutdown accepts its reply, drops pending queries and closes once', async () => {
  const child = server();
  const connection = new LspConnection(child, () => {});
  await connection.initialize({});
  const query = assert.rejects(connection.request('hover',{}), /detenido/);
  const closing = connection.close();
  assert.equal(connection.close(),closing);
  await Promise.all([query,closing]);
  assert.deepEqual(child.packets.map(p => p.method),['initialize','initialized','hover','shutdown','exit']);
  assert.deepEqual(child.signals,[]);
  assert.equal(connection.running,false);
});

test('superseding a stalled initialization cannot invalidate its replacement on late exit', async () => {
  const old = server({manual:true}), fresh = server();
  const events = [];
  const manager = new LspManager((...args) => events.push(args), 'test', folder => folder === '/old' ? old : fresh);
  const first = manager.start('/old');
  await tick();
  assert.equal(await manager.start('/new'),true);
  assert.equal(await first,false);
  assert.deepEqual(old.signals,['SIGTERM']);
  old.send({id:1,result:{capabilities:{}}});
  old.send({method:'textDocument/publishDiagnostics',params:'old'});
  old.emit('exit',1,null);
  fresh.send({method:'textDocument/publishDiagnostics',params:'new'});
  assert.deepEqual(events,[['textDocument/publishDiagnostics','new']]);
  const hover = manager.request('textDocument/hover',{});
  fresh.send({id:fresh.packets.at(-1).id,result:'actual'});
  assert.equal(await hover,'actual');
  await manager.stop();
});

test('queued workspace changes only start the latest server', async () => {
  const first = server({hold:true});
  const started = [];
  const manager = new LspManager(() => {}, 'test', workspace => {
    started.push(workspace);
    return workspace === '/one' ? first : server();
  });
  assert.equal(await manager.start('/one'), true);
  const skip = manager.start('/two'), active = manager.start('/three');
  first.send({id:first.packets.at(-1).id,result:null});
  assert.deepEqual(await Promise.all([skip,active]),[false,true]);
  assert.deepEqual(started,['/one','/three']);
  await manager.stop();
});

test('deadlines cancel the stalled query, late replies do not satisfy a later request', async () => {
  const child = server();
  const connection = new LspConnection(child, () => {}, 20);
  await connection.initialize({});
  await assert.rejects(connection.request('slow',{}), /agotado/);
  const cancel = child.packets.at(-1);
  assert.equal(cancel.method,'$/cancelRequest');
  const result = connection.request('fresh',{});
  child.send({id:cancel.params.id,result:'old'});
  child.send({id:child.packets.at(-1).id,result:'new'});
  assert.equal(await result,'new');
  await connection.close();
});

test('fragmented Unicode, notifications, malformed frames and child errors have bounded lifetimes', async () => {
  const child = server(), messages = [];
  const connection = new LspConnection(child,(method,params) => messages.push([method,params]));
  await connection.initialize({});
  const body = frameMessage({jsonrpc:'2.0',method:'event',params:'¡éxito!'},256,'test');
  for (const byte of body) child.stdout.write(Buffer.from([byte]));
  assert.deepEqual(messages,[['event','¡éxito!']]);
  child.send({method:'workspace/configuration',id:'req',params:{items:[{},{}]}});
  assert.deepEqual(child.packets.at(-1),{jsonrpc:'2.0',id:'req',result:[{},{}]});
  const query = assert.rejects(connection.request('pending',{}), /detenido/);
  child.stdout.write(Buffer.from('Content-Length: 9999999999\r\n\r\n'));
  await query;
  assert.equal(connection.running,false);
  assert.deepEqual(child.signals,['SIGTERM']);
  const other = server({manual:true});
  const loading = new LspConnection(other,() => {});
  const start = assert.rejects(loading.initialize({}),/detenido/);
  other.emit('error',new Error('ENOENT'));
  await start;
  assert.equal(loading.running,false);
});
