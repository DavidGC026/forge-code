import { loadLocalModule } from './local-loader';
import { handleExtensionRejections } from './rejections';
import { readPackage } from './package-info';
import Module from 'module';
import path from 'path';
import { ExtensionRuntime } from './extension-runtime';
import type { ModuleSystemLike } from './module-loader';
import { createFsMementoStore } from './fs-memento-store';
import { createHostResponder, type BootstrapResponderOptions, type RuntimeFactoryInput } from './responder';

export type { BootstrapResponderOptions, RuntimeFactoryInput };
export const HOST_PORT_MESSAGE = 'forge:extension-host-port';

/** Default runtime: the real module system, the real filesystem. */
export function createNodeRuntime(input: RuntimeFactoryInput, mementoStore = createFsMementoStore()): ExtensionRuntime {
  const fs = require('fs') as typeof import('fs');
  return new ExtensionRuntime({
    apiVersion: input.apiVersion,
    workspacePath: input.workspacePath,
    moduleSystem: Module as unknown as ModuleSystemLike,
    readPackage,
    loadModule: process.parentPort
      ? (entry, dir) => loadLocalModule(entry, dir, input.trusted ? input.workspacePath ?? undefined : undefined)
      : entryPoint => require(entryPoint),
    entryPointDeps: {
      realpath: (target) => {
        try {
          return fs.realpathSync(target);
        } catch {
          // Missing paths realpath to themselves so "escaping" and "missing"
          // stay distinguishable in the resolver.
          return path.resolve(target);
        }
      },
      isFile: (target) => {
        try {
          return fs.statSync(target).isFile();
        } catch {
          return false;
        }
      },
    },
    documents: input.documents,
    editors: input.editors,
    // Storage paths travel in each descriptor, decided and sanitised by main.
    mementoStore,
    joinPath: (...segments) => path.join(...segments),
    now: input.now,
    log: input.log,
    reportUnsupportedApi: input.reportUnsupportedApi,
    commandBridge: input.commandBridge,
    request: input.request,
    trusted: input.trusted,
    colorTheme: input.colorTheme,
    scopes: input.scopes,
    configuration: input.configuration,
  });
}

export function createBootstrapResponder(options: BootstrapResponderOptions) {
  return createHostResponder({ ...options, createRuntime: options.createRuntime ?? createNodeRuntime });
}

interface HostMessagePort {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (event: { data: unknown }) => void): void;
  start(): void;
}

interface HostParentPort {
  on(event: 'message', listener: (event: { data: unknown; ports: HostMessagePort[] }) => void): void;
  postMessage(message: unknown): void;
}

/** Wires the responder to the `MessagePortMain` main sends after the fork. */
export function attachParentPort(parentPort: HostParentPort): void {
  parentPort.on('message', (event) => {
    const data = event.data as { type?: unknown } | null;
    if (!data || typeof data !== 'object' || data.type !== HOST_PORT_MESSAGE) return;
    const port = event.ports[0];
    if (!port) return;

    const respond = createBootstrapResponder({
      createRuntime: input => {
        handleExtensionRejections(input.log);
        return createNodeRuntime(input);
      },
      now: () => Date.now(),
      nodeVersion: process.versions.node,
      // Main owns normal termination after acknowledging the reply. An
      // immediate process.exit can overtake the MessagePort delivery.
      // Keep a fallback only for an orphaned host after the 3 s RPC budget.
      exit: (code) => setTimeout(() => process.exit(code), 3250),
      notify: (envelope) => port.postMessage(envelope),
    });
    port.on('message', (incoming) => {
      void Promise.resolve(respond(incoming.data)).then((answer) => {
        if (answer) port.postMessage(answer);
      });
    });
    port.start();
  });
}

// `parentPort` only exists inside a utilityProcess; requiring this module from
// the test runner must not blow up.
if (typeof process !== 'undefined' && process.parentPort) {
  attachParentPort(process.parentPort as unknown as HostParentPort);
}
