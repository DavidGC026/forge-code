'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');
const { createStore } = require('zustand/vanilla');

function setup(saveDocument = async () => ({saved: true})) {
  const calls = [], events = [], timers = new Set();
  const win = {
    electronAPI: {saveDocument: (...args) => { calls.push(args); return saveDocument(...args); }},
    setTimeout: fn => { timers.add(fn); return fn; }, clearTimeout: fn => timers.delete(fn),
  };
  const src = fs.readFileSync(path.join(__dirname,'../../src/store/slices/saveSlice.ts'),'utf8');
  const compiled = ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
  const out = {};
  new Function('exports','window','require',compiled)(out,win,id=>{
    if (id.endsWith('/registry')) return { documentSyncService:{
      revisionFor:()=>1, save:(...args)=>events.push(['save',...args]),change:(...args)=>events.push(['change',...args]),
    }};
    if (id.endsWith('/ipcError')) return {cleanIpcError:s=>s};
    throw Error(id);
  });
  const store = createStore((...args)=>({
    ...out.createSaveSlice(...args),
    activeTabId:'a',autoSave:true,agentWritingPaths:new Set(),
    setActiveTab:id=>args[0]({activeTabId:id}),
    openTabs:['a','b'].map(id=>({id,name:id,path:id,content:id,savedContent:'base',isUnsaved:true})),
  }));
  const update = (id,content) => store.setState(s=>({
    openTabs:s.openTabs.map(t=>t.id===id?{...t,content,isUnsaved:true}:t),
  }));
  return { state:store.getState, calls, events, timers, update, win, store };
}
const tick = () => new Promise(r=>setImmediate(r));

test('each document has an independent autosave, repeated keystrokes coalesce', async () => {
  const {state,calls,timers}=setup();
  for (const id of ['a','b','a']) state().scheduleAutoSave(id);
  assert.equal(timers.size,2);
  for(const run of timers) run();
  await tick();
  assert.equal(calls.length,2);
  assert.ok(state().openTabs.every(t=>!t.isUnsaved));
});

test('a late SSH acknowledgement keeps newer text dirty and synchronizes the extension mirror', async () => {
  const {resolve,promise}=Promise.withResolvers();
  const {state,update,events,calls}=setup(()=>promise);
  const writing=state().saveFile('a');
  await tick();
  update('a','later');
  resolve({saved:true});
  assert.equal(await writing,false);
  const tab=state().openTabs[0];
  assert.equal(tab.savedContent,'a');
  assert.equal(tab.content,'later');
  assert.ok(tab.isUnsaved);
  assert.deepEqual(events,[['save','a','a'],['change','a','later',true]]);
  await state().saveFile('a');
  assert.deepEqual(calls[1],['a','later','a']);
});

test('failed save blocks the entire close and flags the failed tab', async () => {
  const {state}=setup(async file=>{ if(file==='b') throw Error('disk full'); return {saved:true}; });
  const result=state().canClose();
  state().savePrompt.respond('save');
  assert.equal(await result,false);
  assert.equal(state().activeTabId,'b');
  assert.match(state().saveError,/disk full/);
  assert.equal(state().openTabs.length,2);
});

test('discard applies only to the contents the user reviewed', async () => {
  const {state,update}=setup();
  const result=state().canClose(['a']);
  assert.deepEqual(state().savePrompt.files,['a']);
  update('a','late extension edit');
  state().savePrompt.respond('discard');
  assert.equal(await result,false);
  const other=state().canClose(['b']);
  state().savePrompt.respond('cancel');
  assert.equal(await other,false);
});

test('autosave never approves a conflict, manual overwrite rechecks that revision', async () => {
  const {state,calls}=setup(async (_,__,expected)=>expected==='different'?{saved:true}:{saved:false,disk:'different'});
  assert.equal(await state().saveFile('a',true),false);
  assert.equal(state().savePrompt,null);
  assert.ok(state().openTabs[0].isUnsaved);
  const manual=state().saveFile('a');
  await tick();
  state().savePrompt.respond('overwrite');
  assert.ok(await manual);
  assert.deepEqual(calls.at(-1),['a','a','different']);
});

test('extension saves skip stale buffers and never approve conflicts implicitly', async () => {
  const { state, update, calls } = setup(async () => ({ saved: false, disk: 'external' }));
  update('b','user changed it');
  assert.equal(await state().saveFile('b',false,'b'),false);
  assert.equal(calls.length,0);
  assert.equal(await state().saveFile('b',false,'user changed it'),false);
  assert.equal(calls.length,1);
  assert.equal(state().savePrompt,null);
  assert.equal(state().openTabs[1].content,'user changed it');
  assert.equal(state().openTabs[1].isUnsaved,true);
});

test('el guardado de cuadernos nunca escribe el JSON de la pestaña por la ruta de texto', async () => {
  const {state, calls, events, win, store, update}=setup();
  const requests=[];
  const {promise,resolve}=Promise.withResolvers();
  const tab={...state().openTabs[0],notebook:{key:45},content:'celdas'};
  store.setState({openTabs:[tab],formatOnSave:true,formatActiveDocument:assert.fail});
  win.electronAPI.ext={notebooks:{request:async query=>{requests.push(query);return promise;}}};
  const saving=state().saveFile('a');
  await tick();
  update('a','más reciente');
  resolve({ok:true,content:'celdas'});
  assert.equal(await saving,false);
  assert.equal(state().openTabs[0].savedContent,'celdas');
  assert.equal(state().openTabs[0].isUnsaved,true);
  assert.equal(state().openTabs[0].content,'más reciente');
  assert.deepEqual(requests,[{key:45,action:'save',content:'celdas',overwrite:undefined}]);
  assert.deepEqual(calls,[]);
  assert.deepEqual(events,[]);
});

test('un conflicto de cuaderno requiere una decisión y el guardado automático no lo pisa', async () => {
  const {state, calls, events, win, store}=setup();
  store.setState({openTabs:[{...state().openTabs[0],notebook:{key:3}}]});
  const requests=[];
  win.electronAPI.ext={notebooks:{request:async query=>{
    requests.push(query);
    return query.action==='reload'?{ok:true,content:'externo'}:{ok:false,error:'Conflicto',conflict:7};
  }}};
  assert.equal(await state().saveFile('a',true),false);
  assert.equal(state().savePrompt,null);
  const manual=state().saveFile('a');
  await tick();
  state().savePrompt.respond('reload');
  assert.equal(await manual,false);
  assert.deepEqual(requests[2],{key:3,action:'reload',conflict:7});
  assert.equal(state().openTabs[0].content,'externo');
  assert.equal(state().openTabs[0].isUnsaved,false);
  assert.deepEqual(calls,[]);
  assert.deepEqual(events,[]);
});

test('un archivo virtual usa su montaje y nunca la escritura nativa aunque falle la extensión', async () => {
  const { state, store, win, calls } = setup();
  const mount = { key: 5, writable: true, stamp: 2, owner: 'acme.mem' };
  const path = 'memlab:/a';
  store.setState({openTabs: [{ ...state().openTabs[0], path, mounted: mount }]});
  assert.equal(await state().saveFile('a'), false);
  assert.equal(state().openTabs[0].isUnsaved, true);
  const requests = [];
  win.electronAPI.ext = { mounts: { request: async body => { requests.push(body); return { saved: true }; } } };
  assert.equal(await state().saveFile('a'), true);
  assert.equal(state().openTabs[0].isUnsaved, false);
  assert.deepEqual(requests, [{ action: 'save', key: 5, uri: path, content: 'a', expected: 'base' }]);
  assert.deepEqual(calls, []);
});

test('un borrador desconectado exige copia manual y respeta la cancelación del diálogo', async () => {
  const { state, store, win, calls, events } = setup();
  let accepted = false, count = 0;
  win.electronAPI.ext = { mounts: { saveCopy: async text => { count++; assert.equal(text, 'a'); return accepted; } } };
  store.setState({ openTabs: [{ ...state().openTabs[0], path: 'forge-draft:/archivo',
    mounted: { key: 6, writable: false, disconnected: 'memlab:/a' } }] });
  assert.equal(await state().saveFile('a', true), false);
  assert.equal(count, 0);
  assert.equal(await state().saveFile('a'), false);
  assert.equal(state().openTabs[0].isUnsaved, true);
  accepted = true;
  assert.equal(await state().saveFile('a'), true);
  assert.equal(state().openTabs[0].isUnsaved, false);
  assert.deepEqual(calls, []);
  assert.deepEqual(events, []);
});

test('conserva lo escrito mientras una extensión prepara el guardado', async () => {
  const { state, update, calls, win } = setup();
  let done;
  win.electronAPI.ext = { prepareSave: (uri, version, reason) => {
    assert.equal(reason, 2);
    return new Promise(resolve => { done = resolve; });
  } };
  const saving = state().saveFile('a', true);
  await tick();
  update('a', 'más reciente');
  done(null);
  assert.equal(await saving, false);
  assert.deepEqual(calls, []);
  assert.equal(state().openTabs[0].content, 'más reciente');
  win.electronAPI.ext.prepareSave = async (uri, version, reason) => {
    assert.equal(reason, 1);
    update('a', 'formateado');
    return 'formateado';
  };
  assert.equal(await state().saveFile('a'), true);
  assert.deepEqual(calls, [['a', 'formateado', 'base']]);
});
