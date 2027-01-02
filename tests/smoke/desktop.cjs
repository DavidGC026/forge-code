'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { createStoredZip } = require('../extensions/helpers/stored-zip.cjs');

const repo = path.resolve(__dirname, '../..');

async function until(label, read, timeout = 12000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await read();
    if (value) return value;
    await delay(50);
  }
  throw new Error('Tiempo agotado al esperar ' + label);
}

function seed(dir, workspace, profile, fixtures) {
  const modules = require('node:module');
  const load = modules._load;
  fs.mkdirSync(profile);
  fs.writeFileSync(path.join(profile, 'forge-config.json'), JSON.stringify({ lastWorkspace: workspace }));
  // Use the product installer before launching Electron. The only app path
  // accessible to the installer in this process is the temporary profile.
  modules._load = function (name, ...args) {
    if (name === 'electron') return {
      app: { isPackaged: true, getPath(key) { if (key === 'userData') return profile; throw new Error(key); } },
      BrowserWindow: { getAllWindows: () => [] }, clipboard: {}, net: { fetch() { throw new Error('Sin red'); } },
    };
    return load.call(this, name, ...args);
  };
  try {
    const ext = require('../../dist-electron/extensions.js').createExtensionRuntime();
    ext.configureExtensionWorkspace(() => workspace);
    ext.setWorkspaceTrusted(true);
    for (const fixture of fixtures) {
      if (!/^[a-z0-9-]+$/.test(fixture)) throw new Error('Nombre de VSIX inválido.');
      const root = path.join(repo, 'tests', 'fixtures', 'extensions', 'host', fixture);
      const files = fs.readdirSync(root, { recursive: true }).flatMap(file => {
        const target = path.join(root, file);
        return fs.lstatSync(target).isFile()
          ? [{ name: 'extension/' + file.split(path.sep).join('/'), data: fs.readFileSync(target) }] : [];
      });
      const vsix = path.join(dir, fixture + '.vsix');
      fs.writeFileSync(vsix, createStoredZip(files));
      const result = ext.installVsixFromPath(vsix);
      if (!result.enabled) throw new Error('No se pudo instalar ' + fixture);
    }
  } finally { modules._load = load; }
}

async function connect(profile, child, exclude) {
  const target = await until('la ventana de Forge', async () => {
    if (child.exitCode !== null || child.signalCode) throw new Error('El editor se cerró al iniciar.');
    try {
      const port = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) return;
      const reply = await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(1000) });
      return (await reply.json()).find(item => item.type === 'page' && item.webSocketDebuggerUrl !== exclude && item.url.startsWith('file:'))?.webSocketDebuggerUrl;
    } catch { return undefined; }
  }, 20000);
  const socket = new WebSocket(target);
  await once(socket, 'open');
  const pending = new Map();
  let id = 0;
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    const handler = pending.get(message.id);
    if (handler) {
      pending.delete(message.id);
      handler(message);
    }
  });
  socket.addEventListener('close', () => {
    for (const handle of pending.values()) handle({ error: { message: 'Conexión cerrada.' } });
    pending.clear();
  });
  function send(method, params) {
    return new Promise((resolve, reject) => {
      const key = ++id;
      const timer = setTimeout(() => { pending.delete(key); reject(new Error(method)); }, 16000);
      pending.set(key, reply => {
        clearTimeout(timer);
        if (reply.error) reject(new Error(reply.error.message));
        else resolve(reply.result);
      });
      socket.send(JSON.stringify({ id: key, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  const wait = (label, expression, timeout) => until(label, () => evaluate(expression), timeout);
  const click = text => wait(text, '(() => { const button = [...document.querySelectorAll("button")].find(el => ' +
    '!el.disabled && (el.getAttribute("aria-label") || el.textContent.trim()) === ' + JSON.stringify(text) +
    '); if (button) { button.click(); return true; } })()');
  const key = async (name, shift = false, modifiers = 0) => {
    const codes = { Escape: 27, Enter: 13, Tab: 9, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Backspace: 8,
      '\\': 220, 1: 49, 2: 50 };
    const letter = /^[a-z]$/i.test(name);
    const windowsVirtualKeyCode = codes[name] ?? (letter ? name.toUpperCase().charCodeAt(0) : 111 + Number(name.slice(1)));
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', {
      type, key: name, code: letter ? 'Key' + name.toUpperCase() : name, modifiers: modifiers | (shift ? 8 : 0),
      windowsVirtualKeyCode,
    });
  };
  const pointerClick = async expression => {
    const point = await evaluate('(() => { const r = (' + expression + ').getBoundingClientRect();' +
      'return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()');
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    }
  };
  const reload = async () => {
    await evaluate('window.__previousForgePage = true');
    await send('Page.reload', {});
    await until('la recarga del editor', async () => {
      try { return await evaluate('!window.__previousForgePage && !!window.electronAPI?.ext && !!document.querySelector("aside")'); }
      catch { return false; }
    });
  };
  const insertText = text => send('Input.insertText', { text });
  const secondWindow = async () => {
    await evaluate('electronAPI.newWindow(); void 0');
    const second = await connect(profile, child, target);
    await second.wait('la segunda ventana', '!!window.electronAPI?.lsp && !!document.querySelector("aside")');
    return second;
  };
  return { evaluate, wait, click, pointerClick, key, insertText, reload, secondWindow, close: () => socket.close() };
}

async function desktop({ fixtures, setup, run, executable = process.argv[2] || 'release/linux-unpacked/forge-code' }) {
  const binary = path.resolve(executable);
  fs.accessSync(binary, fs.constants.X_OK);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-smoke-'));
  const workspace = path.join(dir, 'proyecto'), profile = path.join(dir, 'perfil'), home = path.join(dir, 'home');
  let child, page, flushed, shutdownFailure = false;
  try {
    fs.mkdirSync(workspace);
    fs.mkdirSync(home);
    setup(workspace);
    seed(dir, workspace, profile, fixtures);
    const env = { HOME: home, LANG: 'C.UTF-8', TMPDIR: dir, PATH: '/usr/bin:/bin' };
    for (const key of ['USER', 'LOGNAME', 'DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR',
      'DBUS_SESSION_BUS_ADDRESS', 'APPIMAGE_EXTRACT_AND_RUN']) if (process.env[key]) env[key] = process.env[key];
    child = spawn(binary, [
      '--user-data-dir=' + profile, '--password-store=basic', '--disable-gpu', '--disable-background-networking',
      '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
    ], { env, cwd: dir, stdio: ['ignore', 'ignore', 'pipe'] });
    const errors = require('node:readline').createInterface({ input: child.stderr });
    flushed = once(errors, 'close');
    errors.on('line', line => {
      process.stderr.write(line + '\n');
      if (line.includes('[forge:ext-host] shutdown no confirmado')) shutdownFailure = true;
    });
    page = await connect(profile, child);
    await page.wait('la interfaz', 'window.electronAPI?.ext && !!document.querySelector("aside")');
    await run(page, workspace);
  } finally {
    if (page) {
      await page.evaluate('electronAPI.close(); void 0').catch(() => undefined);
      page.close();
    }
    if (child?.pid && child.exitCode === null && !child.signalCode) {
      if (!page) child.kill();
      const guard = setTimeout(() => child.kill('SIGKILL'), 5500);
      await once(child, 'exit').finally(() => clearTimeout(guard));
    }
    if (flushed) await flushed;
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
  if (shutdownFailure) throw new Error('El proceso de extensiones terminó sin confirmar su cierre.');
}
module.exports = { desktop };
