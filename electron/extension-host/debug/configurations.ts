import fs from 'fs';
import path from 'path';
import { debugType, readConfigurations, type Configuration, type DebuggerContribution, type DebugOffer } from '../../extensions/domain/debug';
import { parseJsonc } from '../../extensions/infrastructure/jsonc';
import { CancellationTokenSource, Disposable, Uri, type CancellationToken } from '../vscode-api/primitives';
import { DebugAdapterExecutable, type Breakpoint, type Descriptor, type Tracker } from '../vscode-api/debug-types';

type Folder = { uri: Uri; index: number; name: string };
type Result<T> = T | undefined | null | PromiseLike<T | undefined | null>;
type Provider = {
  provideDebugConfigurations?(folder: Folder, token: CancellationToken): Result<Configuration[]>;
  resolveDebugConfiguration?(folder: Folder, input: Configuration, token: CancellationToken): Result<Configuration>;
  resolveDebugConfigurationWithSubstitutedVariables?(folder: Folder, input: Configuration, token: CancellationToken): Result<Configuration>;
};
export type DebugSessionApi = {
  id: string; type: string; name: string; configuration: Configuration; workspaceFolder: Folder;
  parentSession?: DebugSessionApi;
  customRequest(command: string, args?: unknown): Promise<unknown>;
  getDebugProtocolBreakpoint(item: Breakpoint): Promise<unknown>;
};
type AdapterFactory = {
  createDebugAdapterDescriptor(session: DebugSessionApi, executable?: DebugAdapterExecutable): Result<Descriptor>;
};
type TrackerFactory = { createDebugAdapterTracker(session: DebugSessionApi): Result<Tracker> };

function relativeFile(base: string, target: string) {
  const root = fs.realpathSync(base);
  const resolved = fs.realpathSync(path.resolve(base, target));
  const relative = path.relative(root, resolved);
  if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep) ||
      !fs.statSync(resolved).isFile()) throw new Error('Ruta de depuración fuera de la carpeta.');
  return resolved;
}

function projectConfigurations(workspace: string) {
  try {
    const file = relativeFile(workspace, '.vscode/launch.json');
    if (fs.statSync(file).size <= 1024 * 1024) return parseJsonc(fs.readFileSync(file, 'utf8')).configurations;
  } catch { /* launch.json is optional. Providers can supply choices independently. */ }
  return [];
}

function substitute(config: Configuration, workspace: string, file?: string) {
  const variables: Record<string, string | undefined> = {
    workspaceFolder: workspace, workspaceRoot: workspace, workspaceFolderBasename: path.basename(workspace),
    cwd: workspace, pathSeparator: path.sep, file, fileBasename: file && path.basename(file),
    fileDirname: file && path.dirname(file), fileExtname: file && path.extname(file),
    fileBasenameNoExtension: file && path.parse(file).name, relativeFile: file && path.relative(workspace, file),
  };
  return JSON.parse(JSON.stringify(config, (_key, value) => typeof value === 'string'
    ? value.replace(/\$\{([^}]+)\}/g, (raw, token) => {
      if (token.startsWith('command:') || token.startsWith('input:')) throw new Error('La configuración requiere una entrada interactiva.');
      if (!Object.prototype.hasOwnProperty.call(variables, token)) return raw;
      if (variables[token] === undefined) throw new Error('Abre un archivo antes de iniciar la depuración.');
      return variables[token];
    }) : value)) as Configuration;
}

export class DebugConfigurations {
  private providers = new Set<{ type: string; provider: Provider }>();
  private factories = new Map<string, AdapterFactory>();
  private trackers = new Set<{ type: string; factory: TrackerFactory }>();
  private offers = new Map<number, Configuration>();
  private next = 1;
  private revision = 0;
  private source = new CancellationTokenSource();
  readonly folder: Folder;
  constructor(private declarations: DebuggerContribution[], private base: string,
    private workspace: string, private currentFile: () => string | undefined, private changed: (available: boolean) => void) {
    this.folder = { uri: Uri.file(workspace || '/'), index: 0, name: path.basename(workspace) };
  }

  private registration(remove: () => void) {
    this.changed(true);
    return new Disposable(() => {
      remove();
      this.offers.clear();
      this.revision++;
      this.changed(!!this.factories.size || !!this.providers.size);
    });
  }
  api() {
    return {
      registerDebugConfigurationProvider: (type: string, provider: Provider) => {
        if (!(debugType(type) || type === '*') || !provider || this.providers.size >= 64) throw new TypeError('Proveedor inválido.');
        const entry = { type, provider };
        this.providers.add(entry);
        return this.registration(() => this.providers.delete(entry));
      },
      registerDebugAdapterDescriptorFactory: (type: string, factory: AdapterFactory) => {
        if (!debugType(type) || typeof factory?.createDebugAdapterDescriptor !== 'function' ||
            this.factories.has(type) || this.factories.size >= 32) throw new Error('Adaptador inválido o repetido.');
        this.factories.set(type, factory);
        return this.registration(() => this.factories.delete(type));
      },
      registerDebugAdapterTrackerFactory: (type: string, factory: TrackerFactory) => {
        if (!(debugType(type) || type === '*') || typeof factory?.createDebugAdapterTracker !== 'function' || this.trackers.size >= 64)
          throw new TypeError('Observador de depuración inválido.');
        const entry = { type, factory };
        this.trackers.add(entry);
        return new Disposable(() => { this.trackers.delete(entry); });
      },
    };
  }

  async list() {
    const revision = ++this.revision;
    const result: DebugOffer[] = [];
    const choices = new Map<number, Configuration>();
    const project = projectConfigurations(this.workspace);
    const types = new Set([...this.declarations.map(item => item.type), ...this.factories.keys()]);
    for (const type of types) {
      const declaration = this.declarations.find(item => item.type === type);
      const add = (raw: unknown, from: DebugOffer['from']) => {
        for (const config of readConfigurations(raw, type)) {
          if (result.length >= 64 || result.some(row => row.type === type && row.name === config.name)) continue;
          const ticket = this.next++;
          result.push({ name: config.name, type, ticket, from });
          choices.set(ticket, config);
        }
      };
      add(project, 'project');
      for (const entry of this.providers) if (entry.type === type || entry.type === '*') {
        try { add(await entry.provider.provideDebugConfigurations?.(this.folder, this.source.token), 'provider'); }
        catch { /* Other providers and launch.json remain usable. */ }
      }
      add(declaration?.initialConfigurations, 'extension');
      if (!result.some(item => item.type === type) && [...this.providers].some(entry => entry.type === type))
        add([{ type, request: 'launch', name: declaration?.label || type }], 'provider');
    }
    if (this.revision !== revision || this.source.token.isCancellationRequested) return [];
    this.offers = choices;
    return result;
  }

  async resolve(input: string | number | Configuration) {
    let value: Configuration | null | undefined;
    if (typeof input === 'string') {
      if (![...this.offers.values()].some(item => item.name === input)) await this.list();
      value = [...this.offers.values()].find(item => item.name === input);
    } else if (typeof input === 'number') value = this.offers.get(input);
    else if (debugType(input?.type)) value = readConfigurations([input], input.type)[0];
    if (!value) return;
    const type = value.type;
    if (!this.factories.has(type) && !this.declarations.some(entry => entry.type === type)) return;
    let config: Configuration = JSON.parse(JSON.stringify(value));
    for (const method of ['resolveDebugConfiguration', 'resolveDebugConfigurationWithSubstitutedVariables'] as const) {
      if (method === 'resolveDebugConfigurationWithSubstitutedVariables') config = substitute(config, this.workspace, this.currentFile());
      for (const entry of this.providers) if (entry.type === type || entry.type === '*') {
        const fn = entry.provider[method];
        if (!fn) continue;
        value = await fn.call(entry.provider, this.folder, config, this.source.token);
        if (!value || value.type !== type || this.source.token.isCancellationRequested) return;
        config = value;
      }
    }
    return readConfigurations([config], type)[0];
  }

  private executable(item?: DebuggerContribution) {
    if (!item?.program) return;
    const file = relativeFile(this.base, item.program);
    if (!item.runtime) return new DebugAdapterExecutable(file, item.args);
    const command = item.runtime === 'node' ? process.execPath :
      item.runtime.includes('/') || item.runtime.includes('\\') ? relativeFile(this.base, item.runtime) : item.runtime;
    return new DebugAdapterExecutable(command, [...(item.runtimeArgs ?? []), file, ...(item.args ?? [])]);
  }

  async adapter(session: DebugSessionApi) {
    const { type } = session;
    const defaultAdapter = this.executable(this.declarations.find(item => item.type === type));
    const factory = this.factories.get(type);
    const descriptor = factory ? await factory.createDebugAdapterDescriptor(session, defaultAdapter) : defaultAdapter;
    if (!descriptor) throw new Error('La extensión no proporcionó un adaptador de depuración.');
    const trackers: Tracker[] = [];
    for (const entry of this.trackers) if (entry.type === type || entry.type === '*') {
      try {
        const tracker = await entry.factory.createDebugAdapterTracker(session);
        if (tracker) trackers.push(tracker);
      } catch { /* Trackers are observers. */ }
    }
    return { descriptor, trackers };
  }
  dispose() {
    this.source.cancel();
    this.source.dispose();
    this.providers.clear();
    this.factories.clear();
    this.trackers.clear();
    this.offers.clear();
  }
}
