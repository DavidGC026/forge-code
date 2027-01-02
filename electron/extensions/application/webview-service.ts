import {
  readBounds, readWebOptions, viewLimits, viewTitle, viewToken, viewType, webJSON,
  type WebBounds, type WebEvent, type WebOptions, type WebPanel, type WebRequest, type WebSignal, type WebSnapshot,
  type WebUpdate,
} from '../domain/webviews';
import { viewColumn } from '../domain/editor-tabs';
import type { CustomEditorDeclaration, OpenWith } from '../domain/custom-editors';
import { editorFile } from './custom-editor-file';
import type { ViewManifest } from '../domain/view-manifest';
import { readOptions } from '../domain/trees';
import { WebviewHistory, type SavedPanel } from './webview-history';
import type { SecretRepository } from './extension-secrets';
import { WebviewResolver } from './webview-resolver';
import { webCommand, webResource } from './webview-resources';

export type SurfaceOptions = {
  client: number; token: string; nonce: string; html: string; scripts: boolean; sidebar?: boolean;
  live(): boolean;
  resource(pathname: string): ReturnType<typeof webResource>;
  ready(): void;
  fail(): void;
  shortcut(action: WebSignal): void;
  state(): string | undefined;
  save(value: string): void;
  message(value: string): void;
  link(value: string): void;
};
export type WebSurface = {
  layout(bounds?: WebBounds): void;
  focus(): void;
  post(message: string): void;
  dispose(): void;
};
export type WebOwner = {
  customEditors?: readonly CustomEditorDeclaration[]; id: string; dir: string; activationEvents?: readonly string[]; views?: readonly ViewManifest[] };
type Options = Parameters<typeof webResource>[0] & {
  show?(client: number, file: string): Promise<boolean>;
  shortcut?(client: number, key: number, action: WebSignal): void;
  repository?: SecretRepository;
  activate?(owner: string, reason: string): Promise<void>;
  trusted(): boolean;
  workspace(): string | null;
  client(): number | undefined;
  mount(options: SurfaceOptions): WebSurface;
  changed(client: number): void;
  open(value: string, owner: string): Promise<unknown>;
  approve(owner: string, command: string): Promise<boolean>;
  send(owner: string, payload: WebEvent): Promise<unknown>;
};
type Panel = {
  saved?: SavedPanel; model: WebPanel; client: number; token: string; nonce: string; workspace: string; dir: string; owner: string;
  html: string; options: WebOptions; state?: string; surface?: WebSurface; bounds?: WebBounds; covered?: boolean;
  /** Its group has the focus. True until the window says otherwise. */
  active: boolean; column: number;
  ready: boolean; queue: string[]; sending: number; hidden: number; generation: number;
};

export class WebviewService {
  private owners = new Map<string, WebOwner>();
  private panels = new Map<number, Panel>();
  private nextKey = 1;
  private revision = 0;
  private history: WebviewHistory;
  readonly resolver: WebviewResolver;
  constructor(private options: Options) {
    this.history = new WebviewHistory(options.repository);
    this.resolver = new WebviewResolver({
      check: (owner, file, text) => editorFile(options, owner, file, text),
      show: (client, file) => options.show?.(client, file) ?? Promise.resolve(false),
      customExists: (client, owner, query) => {
        const entry = [...this.panels.values()].find(item => item.client === client && item.owner === owner &&
          item.model.editor?.file === query.file && item.model.type === query.type && this.live(item));
        if (!entry) return false;
        if (!query.preserve) this.update(owner, { kind: 'show', token: entry.token, preserve: false });
        return true;
      },
      workspace: options.workspace, history: this.history,
      restored: slot => [...this.panels.values()].some(item => item.saved?.id === slot),
      activate: options.activate, deliver: options.send, live: () => options.trusted() && !!options.workspace(),
      exists: (client, owner, type) => [...this.panels.values()].some(item => item.client === client &&
        item.owner === owner && item.model.sidebar && item.model.type === type && this.live(item)),
      discard: token => {
        const entry = [...this.panels.values()].find(item => item.token === token);
        if (entry) this.remove(entry, true);
      },
    });
  }

  begin(owners: WebOwner[]) {
    this.history.end();
    this.resolver.begin(owners);
    for (const item of this.panels.values()) this.remove(item, false);
    this.owners = new Map(owners.map(record => [record.id, record]));
  }

  disconnect(client: number) {
    this.history.flush();
    this.resolver.disconnect(client);
    for (const item of this.panels.values()) if (item.client === client) this.remove(item, true);
  }

  openWith(owner: string, query: OpenWith) {
    const client = this.options.client();
    return client ? this.resolver.custom(client, owner, query) : false;
  }

  restore(client = this.options.client()) {
    if (client) return this.resolver.restore(client);
  }

  snapshot(client: number): WebSnapshot {
    return { revision: this.revision, panels: [...this.panels.values()].filter(item =>
      item.client === client && this.live(item)).map(item => ({ ...item.model })) };
  }

  update(owner: string, change: WebUpdate) {
    const record = this.owners.get(owner);
    const workspace = this.options.workspace();
    if (!record || !workspace || !this.options.trusted() || !viewToken(change?.token)) return false;
    const item = [...this.panels.values()].find(value => value.token === change.token);
    if (change.kind === 'create') {
      const ticket = this.resolver.ticket(change.token);
      if (!!ticket !== !!change.resolved ||
          (ticket && (ticket.owner !== owner || ticket.request.type !== change.type))) return false;
      const custom = ticket?.request.role === 'custom';
      if ((custom && (change.mode !== 'readonly' && (change.mode !== 'text' || !ticket?.prepared))) ||
          (!custom && change.mode !== undefined)) return false;
      const client = ticket?.client ?? this.options.client();
      const options = readWebOptions(change.options);
      const title = viewTitle(change.title);
      if (!client || item || !options || options.forms || !viewType(change.type) || !title || !viewToken(change.nonce) ||
        this.panels.size >= viewLimits.total ||
        [...this.panels.values()].filter(value => value.owner === owner).length >= viewLimits.perOwner) return false;
      const model: WebPanel = {
        key: this.nextKey++, owner, type: change.type, title, reveal: ticket && !custom ? 0 : this.revision + 1,
        sidebar: ticket?.request.role === 'sidebar',
        ...(custom && ticket?.request.file && change.mode && {
          editor: { file: ticket.request.file, mode: change.mode, displayName: ticket.displayName ?? change.type },
        }),
        preserve: custom ? ticket?.request.preserve === true : change.preserve === true, loading: true,
        column: viewColumn(change.column),
      };
      const panel: Panel = {
        model, owner, client, dir: record.dir, workspace, token: change.token, nonce: change.nonce,
        state: ticket?.request.state,
        saved: this.history.bind(workspace, record, ticket?.request.role ?? 'panel', change.type, ticket?.slot,
          ticket?.request.file),
        active: true, column: 1,
        options, html: '', ready: false, queue: [], sending: 0, hidden: 0, generation: 0,
      };
      if (model.editor?.mode === 'text') {
        for (const previous of this.panels.values()) {
          const editor = previous.model.editor;
          if (client === previous.client && editor?.mode === 'text' && editor.file === model.editor.file)
            this.remove(previous, true, true);
        }
      }
      this.panels.set(model.key, panel);
      panel.saved?.save(title, panel.state);
      this.changed(panel);
      return true;
    }
    if (!item || item.owner !== owner || !this.live(item)) return false;
    switch (change.kind) {
      case 'dispose': this.remove(item, false, true); break;
      case 'title': {
        const title = viewTitle(change.title);
        if (!title) return false;
        item.model.title = title;
        item.saved?.save(title, item.state);
        this.changed(item);
        break;
      }
      case 'details': {
        if (!item.model.sidebar) return false;
        const { badge, description } = readOptions(change.details);
        item.model.description = description;
        item.model.badge = badge;
        this.changed(item);
        break;
      }
      case 'show':
        item.model.reveal = this.revision + 1;
        item.model.preserve = change.preserve === true;
        item.model.column = viewColumn(change.column);
        this.changed(item);
        break;
      case 'content': {
        const options = readWebOptions(change.options);
        if (!options || options.forms || typeof change.html !== 'string' || change.html.length > viewLimits.html) return false;
        item.options = options;
        item.html = change.html;
        this.unmount(item);
        item.model.error = undefined;
        if (item.bounds) this.mount(item);
        else this.changed(item);
        break;
      }
      case 'post': {
        if (!item.options.scripts || !webJSON(change.message) || item.model.error || (!item.surface && item.hidden)) return false;
        if (item.ready && item.surface) item.surface.post(change.message);
        else {
          if (item.queue.length >= viewLimits.queue ||
              item.queue.reduce((sum, value) => sum + value.length, change.message.length) > viewLimits.pending) return false;
          item.queue.push(change.message);
        }
        break;
      }
      default: return false;
    }
    return true;
  }

  request(client: number, query: WebRequest, width: number, height: number) {
    const item = this.panels.get(query?.key);
    if (!item || item.client !== client || !this.live(item)) return false;
    switch (query.action) {
      case 'close': this.remove(item, true, true); break;
      case 'retry':
        if (!item.bounds || !item.model.error) return false;
        this.mount(item);
        break;
      case 'focus':
        if (!item.bounds || !item.surface) return false;
        item.surface.focus();
        break;
      case 'state': {
        if (item.model.sidebar || typeof query.active !== 'boolean' || (query.column !== 1 && query.column !== 2)) return false;
        if (item.active === query.active && item.column === query.column) break;
        const moved = item.column !== query.column;
        item.active = query.active;
        item.column = query.column;
        if (item.bounds || moved) this.visibility(item);
        break;
      }
      case 'layout': {
        const bounds = readBounds(query.bounds!, width, height);
        if (query.bounds !== undefined && !bounds) return false;
        const wasVisible = !!item.bounds;
        item.bounds = bounds;
        item.covered = query.covered === true;
        if (bounds && !item.surface && !item.model.error) this.mount(item);
        else item.surface?.layout(item.covered ? undefined : bounds);
        if (wasVisible === !!bounds) break;
        if (!bounds) {
          item.hidden = ++this.revision;
          if (!item.options.retain) this.unmount(item);
          const hidden = [...this.panels.values()].filter(p => p.surface && !p.bounds).sort((a, b) => b.hidden - a.hidden);
          for (const stale of hidden.slice(viewLimits.retained)) this.unmount(stale);
        }
        this.visibility(item);
        break;
      }
      default: return false;
    }
    return true;
  }

  private mount(item: Panel) {
    const { token, owner, client, html, nonce } = item;
    const generation = ++item.generation;
    const live = () => this.live(item) && item.generation === generation;
    item.model.loading = true;
    item.model.error = undefined;
    const fail = () => {
      if (!live()) return;
      this.unmount(item);
      item.model.loading = false;
      item.model.error = 'No se pudo cargar la vista de la extensión.';
      this.changed(item);
    };
    try {
      item.surface = this.options.mount({
        token, nonce, client, html, live, scripts: item.options.scripts, sidebar: item.model.sidebar, fail,
        resource: pathname => webResource(this.options, item, pathname, live),
        ready: () => {
          if (!live() || !item.surface) return;
          item.ready = true;
          item.model.loading = false;
          for (const text of item.queue.splice(0)) item.surface.post(text);
          this.changed(item);
        },
        shortcut: action => {
          if (live() && !item.model.sidebar && item.bounds && !item.covered)
            this.options.shortcut?.(client, item.model.key, action);
        },
        state: () => live() ? item.state : undefined,
        save: value => {
          if (live() && item.options.scripts && (value === '' || webJSON(value, viewLimits.state))) {
            item.state = value || undefined;
            item.saved?.save(item.model.title, item.state);
          }
        },
        message: message => {
          if (!live() || !item.options.scripts || !webJSON(message) || item.sending >= viewLimits.queue) return;
          item.sending++;
          void this.send(item, { kind: 'message', token, message }).finally(() => item.sending--);
        },
        link: value => {
          if (!live() || !item.bounds || item.covered || typeof value !== 'string') return;
          if (/^https:\/\//i.test(value)) void this.options.open(value, owner).catch(() => {});
          const detail = webCommand(value, item.options.commands);
          if (detail) void this.options.approve(owner, detail.command).then(allowed => {
            if (allowed && live() && item.bounds && !item.covered) this.send(item, { kind: 'command', token, ...detail });
          }).catch(() => {});
        },
      });
      item.surface.layout(item.covered ? undefined : item.bounds);
      this.changed(item);
    } catch { fail(); }
  }

  private unmount(item: Panel) {
    item.generation++;
    item.ready = false;
    item.queue.length = 0;
    item.surface?.dispose();
    item.surface = undefined;
  }

  private remove(item: Panel, notify: boolean, explicit = false) {
    if (explicit && !item.model.sidebar) item.saved?.forget();
    this.panels.delete(item.model.key);
    this.unmount(item);
    if (notify) this.send(item, { kind: 'dispose', token: item.token });
    this.changed(item);
  }

  private visibility(item: Panel) {
    const visible = !!item.bounds;
    void this.send(item, { kind: 'visibility', token: item.token, visible, active: visible && item.active, column: item.column });
  }

  private send(item: Panel, event: WebEvent) {
    return this.options.send(item.owner, event).catch(() => false);
  }
  private changed(item: Panel) {
    this.revision++;
    this.options.changed(item.client);
  }
  private live(item: Panel) {
    return this.panels.get(item.model.key) === item && this.options.trusted() && this.options.workspace() === item.workspace;
  }
}
