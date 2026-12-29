import path from 'node:path';
import { createHash } from 'node:crypto';
import { RpcError, type ExtensionHostDescriptor } from '../../../domain/rpc-protocol';
import type { SshPreferences } from '../../../domain/ssh-profile';
import { hostStorage } from '../host-storage';
import type { SeparateHost } from '../routed-host';
import { record, remoteSettings, resources, type Data } from './resources';
import { createSshLauncher } from './launcher';
import { collectPackage } from './package';

type Options = {
  descriptor: ExtensionHostDescriptor; workspace: string; storageRoot: string;
  packageRoot: string; digest: string; authorized(): boolean; preferences?: SshPreferences;
};
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const unsupported = () => new RpcError('UNSUPPORTED_API', 'La operación no está disponible para extensiones SSH.');

export function sshHost(options: Options): SeparateHost {
  const { descriptor, workspace, authorized } = options;
  const project = resources(workspace);
  const base = path.join(options.storageRoot, 'ssh', hash(project.target), hash(descriptor.id));
  const storage = hostStorage({
    ...descriptor, globalStoragePath: path.join(base, 'global'),
    workspaceStoragePath: path.join(base, 'workspace', hash(project.root)),
  });
  const current = () => {
    if (!authorized()) throw new RpcError('CANCELLED', 'Finalizó el permiso de la extensión SSH.');
  };

  function registration(data: Data) {
    if (data.op !== 'register') return data;
    const definition = record(data.definition);
    if (!Array.isArray(definition.filters)) throw unsupported();
    const filters = definition.filters.flatMap(input => {
      const filter = record(input);
      if (filter.scheme && filter.scheme !== 'file') return [];
      const pattern = record(filter.pattern);
      return [{ ...filter, scheme: 'ssh', ...(pattern.base ? {
        pattern: { ...pattern, base: project.encode(pattern.base) },
      } : {}) }];
    });
    return { ...data, definition: { ...definition, filters } };
  }

  function languageResult(output: unknown) {
    const answer = record(output);
    if (!Array.isArray(answer.value)) return output;
    return { ...answer, value: answer.value.flatMap(item => {
      const resource = record(item);
      if (!resource.uri) return [item];
      if (answer.kind === 'links' && typeof resource.uri === 'string' && /^https?:\/\//i.test(resource.uri)) return [item];
      try { return [{ ...resource, uri: project.encode(resource.uri) }]; }
      catch { return []; }
    }) };
  }

  const encodeEntry = (entry: unknown) => {
    const data = record(entry);
    return { ...data, uri: project.encode(data.uri) };
  };

  return {
    launcher: createSshLauncher({
      target: project.target, authorized,
      async read() {
        current();
        const transfer = await collectPackage(options.packageRoot, descriptor);
        if (transfer.digest !== options.digest)
          throw new Error('El paquete cambió desde su autorización. Retira el permiso y vuelve a concederlo.');
        return transfer;
      },
    }),
    initialize(snapshot) {
      current();
      if (!snapshot.trust || snapshot.workspace !== workspace || descriptor.target !== 'ssh') throw unsupported();
      const { id, version, main, extensionMode } = descriptor;
      return {
        apiVersion: snapshot.apiVersion, workspace: project.root, trust: true,
        colorTheme: snapshot.colorTheme, configuration: remoteSettings(options.preferences ?? snapshot.configuration), scopes: {},
        documents: project.files(snapshot.documents), editors: project.editors(snapshot.editors),
        extensions: [{ id, version, main, extensionMode, target: 'ssh', dir: '/extension',
          globalStoragePath: '/global', workspaceStoragePath: '/workspace', mementos: storage.snapshot() }],
      };
    },

    /** Map workbench messages. The desktop can have buffers for multiple
     * windows. Never forward a file outside the selected authority and root. */
    async forward(method, payload, send) {
      current();
      const body = record(payload);
      switch (method) {
        case 'documents.willSave': {
          const uri = project.match(body.uri);
          if (!uri) return [];
          const result = await send({ uri, reason: body.reason, version: body.version });
          current();
          return result;
        }
        case 'documents.sync': {
          const document = record(body.document);
          const uri = project.match(body.uri ?? document.uri);
          if (!uri || (document.uri && project.match(document.uri) !== uri)) return null;
          return send({ kind: body.kind, uri, ...(body.document ? { document: { ...document, uri } } : {}) });
        }
        case 'editors.sync': return send(project.editors(payload));
        case 'configuration.update': return send({ values: remoteSettings(options.preferences ?? body.values), scopes: {} });
        case 'commands.execute': {
          const args = Array.isArray(body.args) ? body.args.map(arg => {
            const resource = record(arg).$forgeResource;
            return resource === undefined ? arg : { $forgeResource: project.decode(resource) };
          }) : [];
          return send({ command: body.command, args });
        }
        case 'languages.provide': {
          const global = body.uri === '' && body.version === 0;
          const uri = global ? '' : project.match(body.uri);
          if (!global && !uri) return null;
          const output = await send({ ...body, uri });
          current();
          return languageResult(output);
        }
        case 'lifecycle.activate': case 'lifecycle.deactivate': case 'window.theme':
        case 'window.uiEvent': case 'window.treeEvent': case 'languages.cancel': case 'languages.invoke':
          return send(payload);
        default: throw unsupported();
      }
    },

    /** The server owns a single package. It cannot ask Forge to run
     * processes, disclose local secrets or resolve another SSH target. */
    async request(envelope, delegate) {
      current();
      if (envelope.extensionId !== descriptor.id) throw unsupported();
      const body = record(envelope.payload);
      switch (envelope.method) {
        case 'storage.memento': return storage.update(body);
        case 'languages.register': return delegate(registration(body));
        case 'languages.ids': case 'window.tree': case 'window.revealTree': case 'window.showMessage':
          return delegate();
        case 'window.ui':
          if (body.op === 'clipboard' || body.op === 'context' || record(body.question).password) throw unsupported();
          return delegate();
        case 'documents.open': {
          const result = record(await delegate(encodeEntry(body)));
          current();
          return { ...result, uri: project.decode(result.uri) };
        }
        case 'editors.decorations':
          if (body.op === 'dispose') return delegate();
          return delegate(encodeEntry(body));
        case 'languages.diagnostics': case 'documents.save': case 'editors.show':
          return delegate(encodeEntry(body));
        case 'workspace.applyEdit': {
          if (!Array.isArray(body.files)) throw unsupported();
          const result = record(await delegate({ files: body.files.map(encodeEntry),
            ...(body.rename ? { rename: encodeEntry(body.rename) } : {}) }));
          current();
          return { ...result, files: Array.isArray(result.files) ? result.files.map(project.decode) : [] };
        }
        default: throw unsupported();
      }
    },
  };
}
