import { createHostResponder, type RuntimeFactoryInput } from '../extension-host/responder';
import { ExtensionRuntime } from '../extension-host/extension-runtime';
import type { ModuleSystemLike } from '../extension-host/module-loader';
import { join } from './path';

type WorkerScope = {
  addEventListener(type: 'message', fn: (event: MessageEvent) => void, options: { once: true }): void;
  importScripts(script: string): void;
};
const scope = globalThis as unknown as WorkerScope;
const loadBundle = scope.importScripts.bind(scope, '/bundle.js');

/** A VS Code browser entry is a single CommonJS bundle. Only its own
 * vscode facade is importable. No Node loader or source evaluation. */
function webRuntime(input: RuntimeFactoryInput) {
  const moduleSystem: ModuleSystemLike = {
    _load(name) { throw new Error('Dependencia no disponible en Web Worker: ' + name); },
  };
  let loaded: { exports: unknown } | undefined;
  return new ExtensionRuntime({
    ...input, moduleSystem, joinPath: join,
    entryPointDeps: { realpath: target => target, isFile: target => target.endsWith('/bundle.js') },
    loadModule(filename) {
      if (!loaded) {
        const module = { exports: {} };
        Object.defineProperties(scope, {
          module: { value: module }, exports: { value: module.exports },
          require: { value: (name: string) => moduleSystem._load(name, { filename }, false) },
        });
        loadBundle();
        loaded = module;
      }
      return loaded.exports;
    },
    mementoStore: {
      read: (key, descriptor) => descriptor.mementos?.[key] ?? {},
      async write(key, descriptor, state) {
        await input.request('storage.memento', { scope: key, state }, descriptor.id);
        if (descriptor.mementos) descriptor.mementos[key] = state;
      },
    },
  });
}

scope.addEventListener('message', event => {
  // The preload hands this port to the bootstrap before loading any bundle.
  // Ordinary messages on the worker's global channel are ignored.
  const port = event.ports[0];
  if (!port) return;
  const send = port.postMessage.bind(port);
  const respond = createHostResponder({
    now: () => Date.now(), nodeVersion: 'web', notify: send, exit: () => {}, createRuntime: webRuntime,
  });
  port.onmessage = async incoming => {
    const reply = await respond(incoming.data);
    if (reply) send(reply);
  };
  port.start();
}, { once: true });
