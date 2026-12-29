'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const {createStore} = require('zustand/vanilla');

const tick = () => new Promise(resolve => setImmediate(resolve));
const block = (ruta,contenido) => '<tool>'+JSON.stringify({name:'escribir_archivo',args:{ruta,contenido}})+'</tool>';

// Run the production renderer and its store against a deterministic bridge.
// No chat service, user profile, model credential or real project is used.
function setup(t) {
  const listeners = new Map(), calls = [], writes = [], saved = [];
  const bridge = {
    ai:{
      onStream(id,callback){listeners.set(id,callback);return {dispose:()=>listeners.delete(id)};},
      async chatStream(request){calls.push({...request, emit:listeners.get(request.streamId)});},
      async abortStream(id){calls.find(c=>c.streamId===id).aborted=true;},
    },
    agent:{
      async readFileSafe(){return null;}, async snapshotFolder(){return [];},
      async initContext(){return {tree:'',manifestFiles:[]};},
      async previewFile(root,ruta){return {path:root+'/'+ruta,before:ruta==='nuevo'?null:'base'};},
      async escribirArchivo(...args){writes.push(args);return {path:args[0]+'/'+args[1],existed:args[3]!==null,bytes:5};},
    },
    forge:{async ensureForgeDir(){return true;},async writeHistory(){return true;}},
  };
  const cache = new Map();
  const win = {electronAPI:bridge};
  const source = path.resolve(__dirname,'../../src');
  function load(file) {
    if (cache.has(file)) return cache.get(file);
    const body = fs.readFileSync(file+'.ts','utf8');
    const js = ts.transpileModule(body,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
    const out={};
    cache.set(file,out);
    new Function('exports','window','require',js)(out,win,name=>{
      if (name==='../store') return {useStore:store};
      if (name==='../extensions/registry') return {documentSyncService:{save:(...args)=>saved.push(args),change(){}}};
      if (name==='../lsp/client') return {lspClient:{changeDocument(){}}};
      return load(path.resolve(path.dirname(file),name));
    });
    return out;
  }
  const {createAiSlice} = load(source+'/store/slices/aiSlice');
  const store = createStore((...args)=>({
    ...createAiSlice(...args), workspacePath:'/ws', aiInitDone:true, aiActiveProvider:'anthropic', aiActiveModel:'test',
    openTabs:[{id:'code',path:'/ws/code',content:'base',savedContent:'base',isUnsaved:false}],
    refreshFileTree(){},
  }));
  const runtime=load(source+'/ai/runtime');
  t.after(()=>runtime.stopUserPrompt());
  const state=store.getState;
  async function send(text) {
    const call=calls.at(-1);
    call.emit('delta',text);call.emit('done',null);
    await tick();
  }
  return {runtime, state, store, bridge, writes, saved, calls, send, listeners};
}

test('a draft never edits a tab or disk, rejection and acceptance cover new and existing files', async t => {
  const {runtime, state, writes, saved, calls, send}=setup(t);
  const promise=runtime.runUserPrompt('cambia');
  await tick();
  const proposal=block('code','modificado');
  calls[0].emit('delta',proposal.slice(0,-10));
  assert.equal(state().openTabs[0].content,'base');
  assert.equal(state().aiMessages.at(-1).liveWrites[0].ruta,'code');
  await send(proposal.slice(-10)+block('nuevo','nuevo')+block('code','final'));
  assert.deepEqual(writes,[]);
  assert.equal(state().aiPendingDiff.before,'base');
  state().aiPendingDiffResolver(false);
  await tick();
  assert.equal(state().aiPendingDiff.creating,true);
  state().aiPendingDiffResolver(false);
  await tick();
  assert.deepEqual(writes,[]);
  assert.equal(state().aiPendingDiff.after,'final');
  state().aiPendingDiffResolver(true);
  await tick();
  assert.deepEqual(writes,[['/ws','code','final','base']]);
  assert.equal(state().openTabs[0].savedContent,'final');
  assert.deepEqual(saved,[['/ws/code','final']]);
  await send('listo');
  await promise;
  assert.equal(state().aiStatus,'idle');
});

test('stop interrupts the real stream id, clears pending decisions and ignores delayed data', async t => {
  const {runtime,state,calls,writes,listeners,send}=setup(t);
  const running=runtime.runUserPrompt('primero');
  await tick();
  calls[0].emit('delta',block('code','a'));
  runtime.stopUserPrompt();
  calls[0].emit('done',null);
  await running;
  assert.equal(calls[0].aborted,true);
  assert.equal(listeners.size,0);
  assert.equal(state().aiPendingDiff,null);
  const second=runtime.runUserPrompt('otra');
  await tick();
  await send(block('code','b'));
  const stale=state().aiPendingDiffResolver;
  runtime.stopUserPrompt();
  stale(true);
  await second;
  assert.equal(calls.length,2);
  assert.deepEqual(writes,[]);
});

test('a change during review prevents writing, and a change during saving stays dirty', async t => {
  const {runtime,state,store,writes,bridge,send}=setup(t);
  const prompt=runtime.runUserPrompt('edita');
  await tick();
  await send(block('code','final'));
  const base=state().openTabs[0];
  const edit=()=>store.setState({openTabs:[{...base,content:'mío',isUnsaved:true}]});
  edit();
  state().aiPendingDiffResolver(true);
  await tick();
  assert.deepEqual(writes,[]);
  assert.equal(state().openTabs[0].content,'mío');
  await send('fin');
  await prompt;
  store.setState({openTabs:[base]});
  bridge.agent.escribirArchivo=async (_ws,_file,after)=>{edit();return {path:'/ws/code',existed:true,bytes:after.length};};
  const second=runtime.runUserPrompt('otra');
  await tick();
  await send(block('code','final'));
  state().aiPendingDiffResolver(true);
  await tick();
  assert.deepEqual(state().openTabs[0],{...base,content:'mío',savedContent:'final',isUnsaved:true});
  await send('fin');
  await second;
});

test('init pins the destination, waits for a decision and rejects missing content', async t => {
  const {runtime,state,store,writes,send}=setup(t);
  store.setState({aiInitDone:false});
  const prompt=runtime.runUserPrompt('/init');
  await tick();
  await send(block('../otro','proyecto'));
  assert.equal(state().aiPendingDiff.relPath,'PROJECT.md');
  state().aiPendingDiffResolver(false);
  await prompt;
  assert.equal(state().aiInitDone,false);
  const bad=runtime.runUserPrompt('/init');
  await tick();
  await send(block('file',undefined));
  await bad;
  assert.deepEqual(writes,[]);
  assert.equal(state().aiInitDone,false);
});
