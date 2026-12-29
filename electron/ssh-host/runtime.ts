import { createNodeRuntime, type RuntimeFactoryInput } from '../extension-host/bootstrap';
import { rpcMementoStore } from '../extension-host/rpc-memento-store';
import { ExtensionFileSystem, ExtensionFileSystemError } from '../extensions/application/extension-file-system';
import { WorkspaceFilesService } from '../extensions/application/workspace-files-service';
import { NodeExtensionFileSystem } from '../extensions/infrastructure/node-extension-file-system';
import { RpcError, type ExtensionHostDescriptor } from '../extensions/domain/rpc-protocol';

/** Files, scans and watchers run next to the project. Editor buffers and
 * user interactions still belong to the desktop broker. */
export function createSshRuntime(input: RuntimeFactoryInput, descriptor: ExtensionHostDescriptor) {
  const fs = new NodeExtensionFileSystem();
  const access = new ExtensionFileSystem({
    fs,
    scopesFor: () => ({ workspace: input.workspacePath, extensionDir: descriptor.dir,
      storagePaths: [descriptor.globalStoragePath, descriptor.workspaceStoragePath] }),
  });
  const files = new WorkspaceFilesService({
    fs, access, workspace: () => input.workspacePath, configuration: input.configuration,
    emit: (owner, event) => runtime.acceptWorkspaceFileEvent(owner, event),
    warn: message => input.log('warn', message, descriptor.id),
  });
  const request: RuntimeFactoryInput['request'] = async (method, payload, owner) => {
    if (owner !== descriptor.id) throw new RpcError('INVALID_PAYLOAD', 'Propietario SSH inválido.');
    try {
      if (ExtensionFileSystem.owns(method))
        return await access.handle(owner, ExtensionFileSystem.operationOf(method), payload);
      if (method.startsWith('workspace.files.'))
        return await files.handle(owner, method.slice('workspace.files.'.length), payload);
    } catch (error) {
      if (error instanceof ExtensionFileSystemError)
        throw new RpcError('INVALID_PAYLOAD', error.message, { code: error.code });
      throw error;
    }
    return input.request(method, payload, owner);
  };
  const runtime = createNodeRuntime({ ...input, request }, rpcMementoStore(request));
  return runtime;
}
