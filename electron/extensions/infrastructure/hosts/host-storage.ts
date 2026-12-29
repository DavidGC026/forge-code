import { createFsMementoStore } from '../../../extension-host/fs-memento-store';
import { RpcError, type ExtensionHostDescriptor } from '../../domain/rpc-protocol';

function checkState(state: unknown): Record<string, unknown> {
  if (state && typeof state === 'object' && !Array.isArray(state)) {
    const text = JSON.stringify(state);
    if (typeof text === 'string' && Buffer.byteLength(text) <= 1024 * 1024) return JSON.parse(text);
  }
  throw new RpcError('INVALID_PAYLOAD', 'El estado debe ser un objeto JSON de hasta 1 MiB.');
}

export function hostStorage(descriptor: ExtensionHostDescriptor) {
  const store = createFsMementoStore();
  return {
    snapshot: () => ({
      global: checkState(store.read('global', descriptor)),
      workspace: checkState(store.read('workspace', descriptor)),
    }),
    async update(payload: unknown) {
      const body = payload as { scope?: unknown; state?: unknown };
      if (body?.scope !== 'global' && body?.scope !== 'workspace') {
        throw new RpcError('INVALID_PAYLOAD', 'Ámbito de almacenamiento inválido.');
      }
      await store.write(body.scope, descriptor, checkState(body.state));
      return null;
    },
  };
}
