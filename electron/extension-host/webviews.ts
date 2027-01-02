import { randomBytes } from 'node:crypto';
import { HostCustomEditors } from './custom-editors';
import type { EditorMode } from '../extensions/domain/custom-editors';
import { WebviewProviders } from './webview-providers';
import { asExtension } from './owner';
import { EventEmitter, Uri } from './vscode-api/primitives';
import type { FeaturePorts } from './feature-ports';
import {
  readWebOptions, viewLimits, viewOrigin, viewScheme, viewTitle, viewType, webJSON,
  type WebDetails, type WebEvent, type WebResolution, type WebUpdate,
} from '../extensions/domain/webviews';

type Options = {
  enableScripts?: boolean; enableForms?: boolean; enableCommandUris?: boolean | readonly string[];
  localResourceRoots?: readonly Uri[]; retainContextWhenHidden?: boolean; enableFindWidget?: boolean;
};
type Show = number | { viewColumn: number; preserveFocus?: boolean };
const random = () => randomBytes(16).toString('hex');

function local(uri: Uri) {
  if (!(uri instanceof Uri) || uri.scheme !== 'file' || uri.authority || !uri.path.startsWith('/') ||
    uri.path.startsWith('//') || uri.path.includes('\0')) throw new TypeError('Se requiere un recurso local.');
  return uri.fsPath;
}

function encode(options: Options, retain: boolean, owns: (id: string) => boolean) {
  const raw = options.enableCommandUris;
  const parsed = readWebOptions({
    scripts: options.enableScripts === true, forms: false, retain,
    commands: Array.isArray(raw) ? raw.filter(id => viewType(id) && owns(id)) : [],
    roots: options.localResourceRoots?.map(local),
  });
  if (!parsed) throw new TypeError('Opciones de vista no válidas.');
  return parsed;
}

export type Panel = ReturnType<typeof makePanel>;
function makePanel(owner: string, viewType: string, label: string, options: Options, ports: FeaturePorts,
  remove: () => void, token: string) {
  const nonce = random();
  const retain = options.retainContextWhenHidden === true;
  const owns = (command: string) => ports.owns(owner, command);
  let current = encode(options, retain, owns);
  let html = '', title = label;
  let active = false, visible = false, disposed = false, column = 1;
  const onDispose = new EventEmitter<void>();
  const onMessage = new EventEmitter<unknown>();
  const onChange = new EventEmitter<unknown>();
  let pending = Promise.resolve(true);
  let queued = 0;
  function finish(notify: boolean) {
    if (disposed) return;
    disposed = true;
    active = visible = false;
    remove();
    if (notify) void send({ kind: 'dispose', token });
    asExtension(owner, () => onDispose.fire());
    onDispose.dispose();
    onChange.dispose();
    onMessage.dispose();
    html = '';
  }
  // Serialize content changes with the first postMessage and closing. A
  // synchronous extension must be able to initialize its panel in one turn.
  function send(change: WebUpdate): Promise<boolean> {
    if (disposed && change.kind !== 'dispose') return Promise.resolve(false);
    if (queued >= viewLimits.queue && change.kind !== 'dispose') {
      if (change.kind !== 'post') throw new Error('Demasiadas actualizaciones de la vista.');
      return Promise.resolve(false);
    }
    queued++;
    pending = pending.then(async () => {
      try {
        if (disposed && change.kind !== 'dispose' && change.kind !== 'create') return false;
        const accepted = await ports.send(owner, 'webviews', change) === true;
        if (!accepted && change.kind === 'create') finish(false);
        return accepted;
      } catch {
        if (change.kind === 'create') finish(false);
        ports.warn(owner, 'No se pudo actualizar la vista de la extensión.');
        return false;
      } finally { queued--; }
    });
    return pending;
  }

  const webview = {
    cspSource: viewOrigin(token), cspNonce: nonce,
    onDidReceiveMessage: onMessage.event,
    asWebviewUri: (uri: Uri) => {
      local(uri);
      return uri.with({ scheme: viewScheme, authority: 'v' + token, path: '/resource' + uri.path.replace(/%/g, '%25') });
    },
    get options(): Options {
      return {
        enableScripts: current.scripts, enableForms: false, enableCommandUris: current.commands.slice(),
        localResourceRoots: current.roots?.map(Uri.file),
      };
    },
    set options(next: Options) {
      if (disposed) return;
      current = encode(next, retain, owns);
      void send({ kind: 'content', token, html, options: current });
    },
    get html() { return html; },
    set html(value: string) {
      if (disposed) return;
      if (typeof value !== 'string' || value.length > viewLimits.html) throw new TypeError('HTML no válido o demasiado grande.');
      if (html === value) return;
      html = value;
      void send({ kind: 'content', token, html, options: current });
    },
    async postMessage(value: unknown) {
      if (disposed || !current.scripts) return false;
      const message = JSON.stringify(value);
      return webJSON(message) && send({ kind: 'post', token, message });
    },
  };
  const panel = {
    viewType, webview, get viewColumn() { return column; },
    options: Object.freeze({ retainContextWhenHidden: retain, enableFindWidget: false }),
    get active() { return active; }, get visible() { return visible; },
    get title() { return title; },
    set title(value: string) {
      const next = viewTitle(value);
      if (!next || next === title || disposed) return;
      title = next;
      void send({ kind: 'title', token, title });
    },
    onDidChangeViewState: onChange.event,
    onDidDispose: onDispose.event,
    reveal: (target?: number, preserveFocus = false) =>
      void send({ kind: 'show', token, preserve: !!preserveFocus, ...(target !== undefined && { column: target }) }),
    dispose: () => finish(true),
  };
  return {
    owner, panel, finish,
    details: (details: WebDetails) => void send({ kind: 'details', token, details }),
    flush: () => pending,
    create: (preserve: boolean, resolved = false, mode?: EditorMode, target?: number) => send({
      kind: 'create', token, nonce, mode, resolved, type: viewType, title, options: current, preserve,
      ...(target !== undefined && { column: target }),
    }),
    async accept(event: WebEvent) {
      if (disposed) return false;
      if (event.kind === 'dispose') finish(false);
      else if (event.kind === 'visibility') {
        const moved = (event.column ?? 1) !== column;
        if (active === event.active && visible === event.visible && !moved) return true;
        column = event.column ?? 1;
        visible = event.visible;
        active = event.active && visible;
        onChange.fire({ webviewPanel: panel });
      } else if (event.kind === 'message' && current.scripts && webJSON(event.message)) {
        onMessage.fire(JSON.parse(event.message));
      } else if (event.kind === 'command' && current.commands.includes(event.command) && owns(event.command) &&
          Array.isArray(event.args)) {
        await ports.execute(event.command, event.args);
      } else return false;
      return true;
    },
  };
}

export class HostWebviews {
  private panels = new Map<string, Panel>();
  readonly custom = new HostCustomEditors(this.ports, (owner, event, opts, mode) => this.resolve(owner, event, opts, mode));
  private providers = new WebviewProviders((owner, event, options) => this.resolve(owner, event, options));
  constructor(private ports: FeaturePorts, private trusted: boolean) {}

  private make(owner: string, token: string, type: string, title: string, options: Options) {
    if (!this.trusted) throw new Error('Las vistas web requieren un espacio de trabajo local de confianza.');
    if (!viewType(type) || !viewTitle(title) || this.panels.has(token))
      throw new TypeError('Identificador o título de vista no válido.');
    const owned = [...this.panels.values()].filter(item => item.owner === owner).length;
    if (owned >= viewLimits.perOwner || this.panels.size >= viewLimits.total) throw new Error('Límite de vistas alcanzado.');
    const entry = makePanel(owner, type, viewTitle(title), options, this.ports, () => this.panels.delete(token), token);
    this.panels.set(token, entry);
    return entry;
  }

  private async resolve(owner: string, event: WebResolution, options: Options, mode?: EditorMode) {
    const entry = this.make(owner, event.token, event.type, event.title, options);
    if (!await entry.create(true, true, mode)) throw new Error('No se pudo abrir la vista.');
    return entry;
  }

  api(owner: string) {
    return {
      ...this.providers.api(owner),
      ...this.custom.api(owner),
      createWebviewPanel: (type: string, title: string, show: Show, options: Options = {}) => {
        const entry = this.make(owner, random(), type, title, options);
        void entry.create(typeof show === 'object' && show?.preserveFocus === true, false, undefined,
          typeof show === 'object' ? show?.viewColumn : show);
        return entry.panel;
      },
    };
  }

  accept(owner: string, event: WebEvent) {
    if (event?.kind === 'resolve') return asExtension(owner, () => event.role === 'custom'
      ? this.custom.resolve(owner, event) : this.providers.resolve(owner, event));
    const entry = this.panels.get(event?.token);
    if (!entry || entry.owner !== owner) return false;
    return asExtension(owner, () => entry.accept(event));
  }

  release(owner?: string) {
    this.custom.release(owner);
    this.providers.release(owner);
    for (const entry of this.panels.values()) if (!owner || entry.owner === owner) entry.finish(!!owner);
  }
}
