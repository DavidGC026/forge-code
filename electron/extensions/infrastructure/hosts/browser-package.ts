import fs from 'node:fs';
import { resolveEntryPoint } from '../../../extension-host/module-loader';
import { createFsMementoStore } from '../../../extension-host/fs-memento-store';
import { RpcError, type ExtensionHostDescriptor } from '../../domain/rpc-protocol';
import type { SeparateHost } from './routed-host';

export const workerScheme = 'forge-worker';
const maxBytes = 32 * 1024 * 1024;

export function readBrowserEntry(descriptor: ExtensionHostDescriptor) {
  if (descriptor.target !== 'web') throw new Error('Se requiere una entrada de navegador.');
  const loaded = resolveEntryPoint(descriptor, {
    realpath: target => {
      try { return fs.realpathSync(target); } catch { return target; }
    },
    isFile: target => {
      try { return fs.statSync(target).isFile(); } catch { return false; }
    },
  });
  if (!loaded.ok || !/\.(?:c?js)$/i.test(loaded.entryPoint)) {
    throw new Error('La entrada browser debe ser un archivo JavaScript dentro de la extensión.');
  }
  const fd = fs.openSync(loaded.entryPoint, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('La entrada browser supera los 32 MiB.');
    return fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
}

// One method per supported operation. Additions to desktop RPC are never
// implicitly exposed to code in the browser.
const allowed = new Set([
  'window.ui', 'window.tree', 'window.revealTree', 'window.showMessage',
  'storage.secrets', 'documents.open', 'documents.save', 'editors.show', 'editors.decorations',
  'workspace.applyEdit', 'languages.register', 'languages.diagnostics', 'languages.ids', 'configuration.write',
  'features.notebooks', 'features.tests', 'features.scm', 'features.uri', 'features.openExternal',
  'features.auth.register', 'features.auth.resolve', 'features.auth.choose',
  ...['stat', 'readFile', 'readDirectory', 'writeFile', 'createDirectory', 'delete', 'rename', 'copy']
    .map(name => 'workspace.fs.' + name),
  ...['watch', 'unwatch', 'find', 'cancel', 'disposeOwner'].map(name => 'workspace.files.' + name),
]);

function checkState(state: unknown): Record<string, unknown> {
  if (state && typeof state === 'object' && !Array.isArray(state)) {
    const text = JSON.stringify(state);
    if (typeof text === 'string' && Buffer.byteLength(text) <= 1024 * 1024) return JSON.parse(text);
  }
  throw new RpcError('INVALID_PAYLOAD', 'El estado debe ser un objeto JSON de hasta 1 MiB.');
}

export function browserPackage(descriptor: ExtensionHostDescriptor, launcher: SeparateHost['launcher']): SeparateHost {
  const store = createFsMementoStore();
  return {
    launcher,
    initialize(snapshot) {
      const mementos = {
        global: checkState(store.read('global', descriptor)),
        workspace: checkState(store.read('workspace', descriptor)),
      };
      return { ...snapshot, extensions: [{ ...descriptor, main: 'bundle.js', mementos }] };
    },
    async request({ extensionId, method, payload }, delegate) {
      if (extensionId !== descriptor.id) throw new RpcError('INVALID_PAYLOAD', 'Identidad de Worker incorrecta.');
      if (method === 'storage.memento') {
        const body = payload as { scope?: unknown; state?: unknown };
        if (body?.scope !== 'global' && body?.scope !== 'workspace') {
          throw new RpcError('INVALID_PAYLOAD', 'Ámbito de almacenamiento inválido.');
        }
        await store.write(body.scope, descriptor, checkState(body.state));
        return null;
      }
      if (allowed.has(method)) return delegate();
      throw new RpcError('UNSUPPORTED_API', 'La operación no está disponible en el entorno web.');
    },
  };
}
