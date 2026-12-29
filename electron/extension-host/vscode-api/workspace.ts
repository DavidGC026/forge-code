import { inMount } from '../../extensions/domain/virtual-files';
import { VirtualFolders, type HostVirtualFiles } from '../virtual-fs/folders';
import { submitEdit } from '../submit-edit';
import type { ExtensionRuntimeOptions } from '../extension-runtime';
import type { OwnedEvents } from './owned-events';
import type { NotebookRegistry } from '../notebook-registry';
import type { DocumentRegistry } from '../document-registry';
import { asExtension } from '../owner';
import { RpcError } from '../../extensions/domain/rpc-protocol';
import { EventEmitter, Uri } from './primitives';
import { resourcePath, resourceUri } from './resource-uri';
import type { TextDocumentState } from './text-document';
import { createFileSystemApi } from './workspace-fs';
import { HostWorkspaceFiles } from './workspace-files';
import { WorkspaceEdit } from './workspace-edit';
import { HostConfiguration } from './configuration';

export function createWorkspaceApi(options: ExtensionRuntimeOptions, registry: DocumentRegistry, extensionId: string,
  notebooks: NotebookRegistry, events: OwnedEvents, mounts?: HostVirtualFiles) {
  const fs = createFileSystemApi((operation, payload) => {
    if (!options.request) {
      options.reportUnsupportedApi(`workspace.fs.${operation}`, extensionId);
      throw new RpcError(
        'UNSUPPORTED_API',
        'El host no puede acceder al sistema de archivos sin conexión con Forge.',
      );
    }
    return options.request(`workspace.fs.${operation}`, payload, extensionId);
  }, scheme => mounts?.writable(extensionId, scheme));
  const virtual = new VirtualFolders();
  const files = new HostWorkspaceFiles({
    virtual: mounts && {
      folders: () => mounts.folders(extensionId),
      list: uri => fs.readDirectory(uri),
    },
    request: (operation, payload) => {
      if (!options.request) return Promise.reject(new RpcError('HOST_UNAVAILABLE', 'El host no tiene conexión con Forge.'));
      return options.request(`workspace.files.${operation}`, payload, extensionId);
    },
    warn: (message) => options.log('warn', message, extensionId),
  });
  const settings = new HostConfiguration(options, extensionId, scope => {
    const uri = scope instanceof Uri ? scope : (scope as { uri?: unknown })?.uri;
    return uri instanceof Uri ? registry.get(resourcePath(uri))?.languageId : undefined;
  });
  const folderChanges = new EventEmitter<{ added: unknown[]; removed: unknown[] }>();
  const grants = new EventEmitter<void>();
  const workspacePath = options.workspacePath;
  const folderUri = workspacePath ? resourceUri(workspacePath) : null;
  const folders = folderUri
    ? [{ uri: folderUri, name: basenameOf(workspacePath as string), index: 0 }]
    : undefined;

  const bind = () => mounts?.bind(extensionId, notice => {
    const diff = virtual.change(notice.folders);
    if (diff.removed.length || notice.changes?.length) {
      for (const doc of registry.textDocuments) {
        const path = resourcePath(doc.uri);
        if (diff.removed.some(folder => inMount(resourcePath(folder.uri), path)) ||
            registry.openVersion(path) === null && notice.changes?.some(change => inMount(change.uri, path)))
          registry.close(path);
      }
    }
    if (diff.added.length || diff.removed.length) folderChanges.fire(diff);
    if (notice.changes) files.virtualChanges(notice.changes);
  });
  bind();

  const api = {
    ...notebooks.api(extensionId),
    get notebookDocuments() { return notebooks.all; },
    getConfiguration: settings.getConfiguration,
    onDidChangeConfiguration: settings.onDidChangeConfiguration,
    isTrusted: options.trusted === true,
    onDidGrantWorkspaceTrust: grants.event,
    // The first workspace folder and trust are fixed for this generation.
    // A replacement starts a new host before activating its extensions.
    onDidChangeWorkspaceFolders: folderChanges.event,
    rootPath: workspacePath ?? undefined,
    createFileSystemWatcher: files.createFileSystemWatcher,
    findFiles: files.findFiles,
    // Documents are workbench state, shared by every extension; what is
    // per-extension is only the subscription, which its `deactivate`
    // disposes along with the rest of `context.subscriptions`.
    get textDocuments() {
      return registry.textDocuments;
    },
    onDidOpenTextDocument: events.wrap(extensionId, registry.onDidOpenTextDocument),
    onDidChangeTextDocument: events.wrap(extensionId, registry.onDidChangeTextDocument),
    onWillSaveTextDocument: events.wrap(extensionId, registry.willSave.event),
    onDidSaveTextDocument: events.wrap(extensionId, registry.onDidSaveTextDocument),
    onDidCloseTextDocument: events.wrap(extensionId, registry.onDidCloseTextDocument),
    saveAll: async (includeUntitled = false) => {
      for (const document of registry.textDocuments) {
        if (!document.isDirty || (document.isUntitled && !includeUntitled)) continue;
        if (!await asExtension(extensionId, () => document.save())) return false;
      }
      return true;
    },

    openTextDocument: async (target: { fsPath?: string } | string) => {
      const uri = typeof target === 'string' ? target
        : target instanceof Uri ? resourcePath(target) : target?.fsPath ?? '';
      if (!uri) {
        throw new RpcError('INVALID_PAYLOAD', 'openTextDocument requiere una ruta.');
      }
      const known = registry.get(uri);
      if (known) return known;
      if (!options.request) {
        options.reportUnsupportedApi('workspace.openTextDocument', extensionId);
        throw new RpcError(
          'UNSUPPORTED_API',
          'El host no puede abrir documentos sin conexión con Forge.',
        );
      }
      // Not open in the workbench: main reads it from disk. No tab is
      // opened — an extension must not reorder the user's editor.
      const answer = await options.request(
        'documents.open',
        { uri },
        extensionId,
      ) as TextDocumentState | null;
      if (!answer) {
        throw new RpcError('INVALID_PAYLOAD', `No se pudo abrir "${uri}".`);
      }
      return registry.adopt(answer);
    },

    applyEdit: async (edit: WorkspaceEdit) => {
      if (!(edit instanceof WorkspaceEdit)) {
        throw new RpcError('INVALID_PAYLOAD', 'applyEdit requiere un WorkspaceEdit.');
      }
      if (edit.size === 0) return true;
      if (!options.request) {
        options.reportUnsupportedApi('workspace.applyEdit', extensionId);
        throw new RpcError(
          'UNSUPPORTED_API',
          'El host no puede aplicar ediciones sin conexión con Forge.',
        );
      }
      // The version travels with each file: it is what lets main refuse an
      // edit computed against text the user has since changed.
      const payload = edit.serialize(
        (uri) => registry.openVersion(uri),
      );
      const answer = await submitEdit(registry, extensionId, payload, options.request);
      if (answer?.applied !== true && typeof answer?.reason === 'string') {
        options.log('info', `edición rechazada: ${answer.reason}`, extensionId);
      }
      return answer?.applied === true;
    },

    fs,
    get workspaceFolders() { return folders && [...folders, ...virtual.list]; },
    name: workspacePath ? basenameOf(workspacePath) : undefined,
    workspaceFile: undefined,

    getWorkspaceFolder: (uri: { fsPath?: string } | string) => {
      if (!folders || !folderUri) return undefined;
      const target = typeof uri === 'string' ? uri : uri instanceof Uri ? resourcePath(uri) : uri?.fsPath ?? '';
      return virtual.find(target)?.folder ??
        (target && isInsidePath(workspacePath as string, target) ? folders[0] : undefined);
    },

    asRelativePath: (
      pathOrUri: { fsPath?: string } | string,
      includeWorkspaceFolder?: boolean,
    ) => {
      const target = typeof pathOrUri === 'string' ? pathOrUri : pathOrUri instanceof Uri ? resourcePath(pathOrUri) : pathOrUri?.fsPath ?? '';
      const found = virtual.find(target);
      if (found) return includeWorkspaceFolder === false ? found.relative : found.folder.name + '/' + found.relative;
      if (!workspacePath || !isInsidePath(workspacePath, target)) return target;
      let relative = target.slice(workspacePath.length).replace(/^[\\/]+/, '');
      if (workspacePath.startsWith('ssh://')) relative = decodeURI(relative);
      return (includeWorkspaceFolder ?? virtual.list.length > 0)
        ? `${basenameOf(workspacePath)}/${relative}`
        : relative;
    },
  };
  return {
    api,
    files,
    settings,
    resume() {
      bind();
      settings.resume();
      files.resume();
    },
    async dispose() {
      settings.dispose();
      grants.dispose();
      folderChanges.dispose();
      await files.dispose();
    },
  };
}

/** Last segment of a path, without pulling `path` into this module: the
 *  host may be reasoning about a remote URI, where the platform separator
 *  is not the right question. */
function basenameOf(target: string): string {
  const cleaned = target.replace(/[\\/]+$/, '');
  const index = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
  const name = index === -1 ? cleaned : cleaned.slice(index + 1);
  return target.startsWith('ssh://') ? decodeURIComponent(name) : name;
}

/** String containment with a separator boundary, mirroring the policy main
 *  applies (`domain/file-access.ts`). */
function isInsidePath(parent: string, target: string): boolean {
  const base = parent.replace(/\\/g, '/').replace(/\/+$/, '');
  const candidate = target.replace(/\\/g, '/');
  return candidate === base || candidate.startsWith(`${base}/`);
}
