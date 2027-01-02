'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setImmediate: tick } = require('node:timers/promises');
const { HostWebviews } = require('../../dist-electron/extension-host/webviews.js');
const { Uri } = require('../../dist-electron/extension-host/vscode-api/primitives.js');
const { WebviewService } = require('../../dist-electron/extensions/application/webview-service.js');
const { webPath, webPolicy, webCommand } = require('../../dist-electron/extensions/application/webview-resources.js');
const { viewLimits, readBounds, readWebOptions } = require('../../dist-electron/extensions/domain/webviews.js');

const owner = 'forge.panel', other = 'forge.other';
const bounds = { x: 15, y: 50, width: 500, height: 480 };
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-view-'));
  const media = path.join(dir, 'media');
  const workspace = path.join(dir, 'project');
  fs.mkdirSync(workspace);
  fs.mkdirSync(media);
  const records = [{ id: owner, dir, views: [
    { type: 'webview', id: 'book', name: 'Notas' }, { type: 'tree', id: 'tree', name: 'Árbol' },
  ] }, { id: other, dir }];
  const mounts = [], commands = [], links = [], updates = [];
  const state = { trusted: true, client: 10, approve: false };
  const service = new WebviewService({
    activate: (id, reason) => state.activate?.(id, reason),
    trusted: () => state.trusted, workspace: () => workspace, client: () => state.client, changed() {},
    mount(options) {
      const info = { options, disposed: false, posts: [], layouts: [] };
      mounts.push(info);
      return {
        layout(bounds) { info.layouts.push(bounds); }, focus() {},
        post(text) { info.posts.push(JSON.parse(text)); }, dispose() { info.disposed = true; },
      };
    },
    open: async (value, id) => links.push([id, value]), approve: async () => state.approve,
    fs: {
      realpath: file => fs.promises.realpath(file), readFile: file => fs.promises.readFile(file),
      stat: async file => ({ type: 1, size: (await fs.promises.stat(file)).size }),
    },
    authorise: (_, file) => fs.promises.realpath(file),
    send: async (id, event) => host.accept(id, event),
  });
  service.begin(records);
  const ports = {
    send: async (id, method, change) => {
      assert.equal(method, 'webviews');
      updates.push(change);
      return service.update(id, change);
    },
    owns: (id, name) => id === owner && name === 'sample.ok',
    execute: async (...args) => commands.push(args), warn: assert.fail,
  };
  const host = new HostWebviews(ports, true);
  const api = host.api(owner);
  const create = (options = {}) => api.createWebviewPanel('tipo', 'Mi vista', 1, {
    enableScripts: true, localResourceRoots: [Uri.file(media)], ...options,
  });
  const request = (action, key = 1, extra = {}, client = state.client) => service.request(client, { action, key, ...extra }, 510, 530);
  const show = key => request('layout', key, { bounds });
  const hide = key => request('layout', key);
  t.after(() => { host.release(); service.begin([]); fs.rmSync(dir, { recursive: true, force: true }); });
  return { api, host, service, state, ports, commands, links, mounts, updates, dir, media, workspace, create, request, show, hide };
}

test('las vistas validan origen, comandos, CSP y límites antes de entregar datos', () => {
  const token = 'b'.repeat(32), origin = 'forge-view://v' + token;
  assert.equal(webPath(token, origin + '/index.html?test'), '/index.html');
  for (const value of ['https://example.org', origin + '@example.org/', origin + ':88/', origin + 'x/', origin + '/a\\b']) {
    assert.equal(webPath(token, value), undefined);
  }
  const policy = webPolicy(true, token);
  assert.match(policy, /script-src 'self' 'nonce-b{32}'/);
  assert.doesNotMatch(policy, /unsafe-eval|script-src[^;]*unsafe-inline/);
  assert.match(webPolicy(false, token), /script-src 'none'/);
  assert.match(webPolicy(true, 'bad'), /script-src 'none'/);
  assert.deepEqual(webCommand('command:good?%5B1%5D', ['good']), { command: 'good', args: [1] });
  for (const value of ['command:other', 'command:good?%XY', 'command:good?{}', 'file:///etc', 'command:good#test']) {
    assert.equal(webCommand(value, ['good']), undefined);
  }
  assert.equal(readWebOptions({ scripts: true, retain: true, forms: false, commands: [], roots: ['\0'] }), undefined);
  assert.equal(readBounds({ ...bounds, y: -1 }, 510, 530), undefined);
  assert.equal(readBounds({ ...bounds, x: 0.5 }, 510, 530), undefined);
  assert.deepEqual(readBounds(bounds, 510, 530), { ...bounds, width: 495 });
});

test('el host mantiene orden, propietario, pestaña y entrega del primer mensaje', async t => {
  const { create, host, service, request, show, mounts, updates } = setup(t);
  const panel = create();
  panel.webview.html = '<article></article>';
  panel.title = 'Lista';
  assert.equal(await panel.webview.postMessage({ ok: true }), true);
  assert.deepEqual(updates.map(u => u.kind), ['create', 'content', 'title', 'post']);
  assert.equal(service.snapshot(10).panels[0].title, 'Lista');
  assert.equal(service.snapshot(11).panels.length, 0);
  assert.equal(request('close', 1, {}, 11), false);
  assert.equal(service.update(other, { kind: 'dispose', token: updates[0].token }), false);
  assert.equal(host.accept(other, { kind: 'dispose', token: updates[0].token }), false);
  assert.equal(show(), true);
  assert.equal(panel.visible && panel.active, true);
  assert.equal(mounts[0].options.html, '<article></article>');
  assert.deepEqual(mounts[0].posts, []);
  mounts[0].options.ready();
  assert.deepEqual(mounts[0].posts, [{ ok: true }]);
  let closed = 0;
  panel.onDidDispose(() => closed++);
  service.disconnect(10);
  panel.dispose();
  assert.equal(closed, 1);
  assert.equal(mounts[0].disposed, true);
  assert.equal(await panel.webview.postMessage(1), false);
});

test('los recursos deben estar en una raíz explícita incluso al resolver enlaces', async t => {
  const { create, mounts, show, dir, media, workspace } = setup(t);
  const file = path.join(media, '1% con ñ.js');
  fs.writeFileSync(file, 'ok');
  fs.writeFileSync(path.join(media, 'privado.txt'), 'oculto');
  fs.writeFileSync(path.join(dir, 'otro.js'), 'otro');
  fs.writeFileSync(path.join(workspace, 'work.js'), 'work');
  if (process.platform !== 'win32') fs.symlinkSync(path.join(dir, 'otro.js'), path.join(media, 'enlace.js'));
  const { webview } = create();
  assert.throws(() => webview.asWebviewUri(Uri.parse('https://example.org')));
  assert.throws(() => webview.asWebviewUri(Uri.file('//equipo/share')));
  const read = async (file, index = 0) => {
    const url = webview.asWebviewUri(Uri.file(file)).toString();
    assert.ok(url.startsWith(webview.cspSource + '/resource/'));
    return mounts[index].options.resource(new URL(url).pathname);
  };
  await tick();
  show();
  assert.equal((await read(file)).data.toString(), 'ok');
  for (const target of [path.join(media, 'privado.txt'), path.join(dir, 'otro.js'), path.join(workspace, 'work.js'),
    path.join(media, 'enlace.js')]) assert.equal(await read(target), undefined);
  webview.options = { enableScripts: true, localResourceRoots: [] };
  await tick();
  assert.equal(await read(file, 1), undefined);
  webview.options = { enableScripts: false };
  await tick();
  assert.equal(await read(file, 2), undefined);
});

test('los comandos exigen lista explícita, aprobación y pertenencia a la extensión', async t => {
  const { create, mounts, show, commands, links, state, request } = setup(t);
  const panel = create({ enableCommandUris: ['sample.ok', 'sample.other'] });
  assert.deepEqual(panel.webview.options.enableCommandUris, ['sample.ok']);
  await tick();
  show();
  const { link } = mounts[0].options;
  link('file:///tmp/a');
  link('https://example.org');
  link('command:sample.ok');
  await tick();
  assert.deepEqual(commands, []);
  assert.deepEqual(links, [[owner, 'https://example.org']]);
  state.approve = true;
  link('command:sample.other');
  link('command:sample.ok?%5B12%5D');
  await tick();
  assert.deepEqual(commands, [['sample.ok', [12]]]);
  link('command:sample.ok');
  request('layout', 1, { bounds, covered: true });
  await tick();
  assert.equal(commands.length, 1);
  assert.equal(mounts[0].disposed, false);
  assert.equal(mounts[0].layouts.at(-1), undefined);
});

test('desmontar o revocar descarta callbacks obsoletos y conserva solo estado acotado', async t => {
  const { create, mounts, show, hide, state, service } = setup(t);
  const panel = create();
  const seen = [];
  panel.webview.onDidReceiveMessage(data => seen.push(data));
  await tick();
  show();
  const first = mounts[0].options;
  first.message('{"a":true}');
  first.message('no es JSON');
  first.save('[2]');
  first.save(JSON.stringify('x'.repeat(viewLimits.state)));
  hide();
  first.message('4');
  first.save('null');
  assert.equal(mounts[0].disposed, true);
  show();
  const second = mounts[1].options;
  assert.equal(second.state(), '[2]');
  state.trusted = false;
  second.message('5');
  assert.equal(service.snapshot(10).panels.length, 0);
  assert.equal(show(), false);
  service.begin([]);
  assert.equal(mounts[1].disposed, true);
  assert.deepEqual(seen, [{ a: true }]);
});

test('la cola, las superficies en segundo plano y el número de paneles tienen límites', async t => {
  const { create, mounts, show, hide, request } = setup(t);
  for (let n = 1; n <= viewLimits.perOwner; n++) {
    const panel = create({ retainContextWhenHidden: true });
    assert.equal(await panel.webview.postMessage('a'.repeat(viewLimits.message)), false);
    await tick();
    show(n);
    hide(n);
  }
  assert.equal(mounts.filter(item => !item.disposed).length, viewLimits.retained);
  assert.throws(() => create(), /Límite/);
  show(1);
  mounts.at(-1).options.fail();
  assert.equal(request('retry'), true);
  assert.equal(mounts.at(-1).disposed, false);
});

test('sin confianza se rechaza la creación y las opciones inseguras no se habilitan', async t => {
  const { ports, api, service, updates } = setup(t);
  assert.throws(() => new HostWebviews(ports, false).api(owner).createWebviewPanel('test', 'test', 1), /confianza/);
  const panel = api.createWebviewPanel('test', 'test', 1, { enableForms: true, enableCommandUris: true });
  assert.equal(panel.webview.options.enableScripts, false);
  assert.equal(panel.webview.options.enableForms, false);
  assert.deepEqual(panel.webview.options.enableCommandUris, []);
  assert.equal(await panel.webview.postMessage(1), false);
  await tick();
  assert.equal(service.update(owner, { ...updates[0], kind: 'post', message: '4' }), false);
  assert.throws(() => { panel.webview.html = 'x'.repeat(viewLimits.html + 1); }, /demasiado/);
});

test('la vista lateral activa al dueño declarado una vez y mantiene la ventana original', async t => {
  const { service, api, state, request, mounts } = setup(t);
  const events = [];
  let view;
  state.activate = async (...args) => { events.push(args); state.client = 22; };
  const provider = api.registerWebviewViewProvider('book', {
    async resolveWebviewView(model, context, cancel) {
      view = model;
      assert.equal(context.state, undefined);
      assert.equal(cancel.isCancellationRequested, false);
      view.title = 'Apuntes';
      view.description = 'Ahora';
      view.badge = { value: 2, tooltip: 'Notas' };
      view.onDidChangeVisibility(() => events.push(view.visible));
      view.webview.html = '<p>Hoy</p>';
    },
  });
  assert.throws(() => api.registerWebviewViewProvider('book', { resolveWebviewView() {} }), /duplicado/);
  const resolve = (id, type) => service.resolver.sidebar(10, id, type);
  assert.equal(await resolve(other, 'book'), false);
  assert.equal(await resolve(owner, 'tree'), false);
  assert.deepEqual(await Promise.all([resolve(owner, 'book'), resolve(owner, 'book')]), [true, true]);
  assert.equal(await resolve(owner, 'book'), true);
  assert.deepEqual(events, [[owner, 'onView:book']]);
  assert.deepEqual(service.snapshot(22).panels, []);
  const info = service.snapshot(10).panels[0];
  assert.equal(info.sidebar, true);
  assert.equal(info.title, 'Apuntes');
  assert.equal(info.description, 'Ahora');
  assert.equal(info.badge.value, 2);
  assert.equal(info.reveal, 0);
  request('layout', info.key, { bounds }, 10);
  assert.equal(mounts[0].options.html, '<p>Hoy</p>');
  request('layout', info.key, {}, 10);
  assert.deepEqual(events.slice(1), [true, false]);
  view.show();
  await tick();
  assert.ok(service.snapshot(10).panels[0].reveal > 0);
  provider.dispose();
  await tick();
  assert.deepEqual(service.snapshot(10).panels, []);
});

test('desconectar durante la activación y rechazar el proveedor no deja paneles sueltos', async t => {
  const { service, api, state } = setup(t);
  let resume;
  state.activate = () => new Promise(resolve => { resume = resolve; });
  api.registerWebviewViewProvider('book', { resolveWebviewView() { throw new Error('fallo'); } });
  const job = service.resolver.sidebar(10, owner, 'book');
  service.disconnect(10);
  resume();
  assert.equal(await job, false);
  state.activate = undefined;
  assert.equal(await service.resolver.sidebar(10, owner, 'book'), false);
  await tick();
  assert.equal(service.snapshot(10).panels.length, 0);
  assert.equal(service.update(owner, { kind: 'create', token: 'a'.repeat(32), nonce: 'b'.repeat(32),
    type: 'book', title: 'Notas', options: { scripts: true, commands: [], forms: false, retain: false }, resolved: true }), false);
});

test('a webview may reuse its explicit nonce only in a strict policy tied to its own origin', () => {
  const panel = 'a'.repeat(32), base = 'b'.repeat(32), custom = 'xYz0'.repeat(8);
  const prefix = '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"> <!-- policy -->';
  const meta = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src forge-view://v' +
    panel + ' data:; script-src \'nonce-' + custom + '\';">';
  const html = prefix + meta + '</head><body></body></html>';
  assert.ok(webPolicy(true, base, html, panel).includes("'nonce-" + custom + "'"));
  for (const invalid of [
    '<script nonce="' + custom + '">alert(1)</script>',
    html.replace(panel, base), html.replace('<!-- policy -->', '</head><body>'),
    html.replace(meta, '<!-- ' + meta + ' -->'), html.replace('<head>', '<script>'),
    html.replace("default-src 'none'", "default-src *"),
    html.replace('script-src', "script-src 'unsafe-inline'"), html.replace('script-src', "script-src *; script-src"),
    html.replace('script-src', 'script-src-elem *; script-src'),
    html.replace(custom, custom + "' 'unsafe-eval"),
    html.replace(custom, 'short'), prefix + '<title>' + meta + '</title>',
  ]) assert.equal(webPolicy(true, base, invalid, panel), webPolicy(true, base));
  assert.equal(webPolicy(false, base, html, panel), webPolicy(false, base));
  assert.equal(webPolicy(true, '', html, panel), webPolicy(false, base));
});

test('a panel reports the column and focus of its editor group', async t => {
  const { api, service, request, show, hide, updates } = setup(t);
  const panel = api.createWebviewPanel('tipo', 'Al lado', { viewColumn: -2, preserveFocus: true }, {});
  const states = [];
  panel.onDidChangeViewState(({ webviewPanel: p }) => states.push([p.visible, p.active, p.viewColumn]));
  await tick();
  assert.equal(updates[0].column, -2);
  const model = () => service.snapshot(10).panels[0];
  assert.deepEqual([model().column, model().preserve], [-2, true]);
  // The window says where it ended up before giving it a size.
  assert.equal(request('state', 1, { active: false, column: 2 }), true);
  show(1);
  await tick();
  request('state', 1, { active: true, column: 2 });
  request('state', 1, { active: true, column: 2 });
  await tick();
  request('state', 1, { active: true, column: 1 });
  await tick();
  hide(1);
  await tick();
  request('state', 1, { active: true, column: 2 });
  await tick();
  assert.deepEqual(states, [[false, false, 2], [true, false, 2], [true, true, 2], [true, true, 1], [false, false, 1], [false, false, 2]]);
  for (const bad of [{ active: 1, column: 1 }, { active: true, column: 3 }, { active: true }])
    assert.equal(request('state', 1, bad), false);
  panel.reveal(1, true);
  await tick();
  assert.deepEqual([model().column, model().preserve], [1, true]);
  panel.reveal();
  await tick();
  assert.equal(model().column, undefined, 'sin columna se queda donde está');
});
