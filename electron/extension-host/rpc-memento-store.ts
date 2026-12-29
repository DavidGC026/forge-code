import type { MementoStore } from './extension-context';
import type { RuntimeFactoryInput } from './responder';

/** Main supplies the initial JSON and owns the storage location. */
export function rpcMementoStore(request: RuntimeFactoryInput['request']): MementoStore {
  return {
    read: (key, descriptor) => descriptor.mementos?.[key] ?? {},
    async write(key, descriptor, state) {
      await request('storage.memento', { scope: key, state }, descriptor.id);
      if (descriptor.mementos) descriptor.mementos[key] = state;
    },
  };
}
