import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { webResource } from '../webview-resources';
import type { SurfaceOptions, WebSurface } from '../webview-service';
import { parseBook } from '../../domain/notebook-data';
import type { OutputLayout, OutputMessage, OutputProvider, OutputRequest } from '../../domain/notebook-renderers';
import type { RendererDeclaration } from '../../domain/notebooks';
import { readBounds, webJSON, type WebBounds, type WebSignal } from '../../domain/webviews';
import type { BookSession } from './documents';
import type { NotebookOwner, NotebookOptions } from './service';
import { rendererPage } from './renderer-page';

type Registration = { owner: string; dir: string; renderer: RendererDeclaration; host: boolean };
type Slot = {
  book: BookSession; provider: Registration; surface?: WebSurface; messaging: boolean;
  timer?: NodeJS.Timeout; bounds?: WebBounds; messages: number; payload: string; source: string;
};
type Context = { current(book: BookSession): boolean; changed(book: BookSession): void };
export type OutputOptions = {
  mount?(options: SurfaceOptions): WebSurface;
  shortcut?(client: number, key: number, action: WebSignal): void;
};

const random = () => randomBytes(16).toString('hex');
const providerId = (owner: string, renderer: string) => JSON.stringify([owner, renderer]);

/** The window specifies a cell and output index, never an entrypoint, a
 * resource directory or bytes to inject into a renderer. */
export class NotebookRenderers {
  private catalog = new Map<string, Registration>();
  private slots = new Map<number, Slot>();
  private sequence = 0;
  constructor(private options: NotebookOptions, private context: Context) {}

  begin(records: NotebookOwner[]) {
    for (const slot of this.slots.values()) this.dismiss(slot.book);
    this.catalog.clear();
    for (const record of records) {
      for (const renderer of record.notebookRenderer ?? []) {
        const host = !!record.main;
        if (!host && renderer.requiresMessaging === 'always') continue;
        if (this.catalog.size >= 256) return;
        this.catalog.set(providerId(record.id, renderer.id), { owner: record.id, dir: record.dir, renderer, host });
      }
    }
  }

  release(owner: string) {
    for (const [key, item] of this.catalog) if (item.owner === owner) this.catalog.delete(key);
    for (const slot of this.slots.values()) if (slot.provider.owner === owner) this.dismiss(slot.book);
  }

  providers(): OutputProvider[] {
    return [...this.catalog.values()].map(({ owner, renderer }) =>
      ({ owner, id: renderer.id, label: renderer.displayName, mimeTypes: renderer.mimeTypes }));
  }

  private live(slot: Slot) {
    return this.slots.get(slot.book.model.key) === slot && this.context.current(slot.book) && slot.book.visible;
  }

  /** Discard the native page when the underlying result changes. Editing
   * unrelated cells does not interrupt an interactive chart. */
  reconcile(book: BookSession) {
    const view = book.model.view;
    const slot = this.slots.get(book.model.key);
    if (!view || !slot || slot.source === book.model.content) return;
    const output = parseBook(book.model.content).cells.find(cell => cell.id === view.cell)?.outputs?.[view.index];
    if (!output || slot.payload !== JSON.stringify(output)) this.dismiss(book);
    else slot.source = book.model.content;
  }

  dismiss(book: BookSession) {
    const slot = this.slots.get(book.model.key);
    book.model.view = undefined;
    if (!slot) return;
    this.slots.delete(book.model.key);
    clearTimeout(slot.timer);
    slot.surface?.dispose();
  }

  private fail(slot: Slot) {
    if (this.slots.get(slot.book.model.key) !== slot) return;
    const view = slot.book.model.view;
    this.dismiss(slot.book);
    if (view) slot.book.model.view = { ...view, loading: false, error: 'La extensión no pudo mostrar esta salida.' };
    this.context.changed(slot.book);
  }

  async request(book: BookSession, query: OutputRequest) {
    const { model } = book;
    if (query.action === 'dismiss') {
      if (model.view?.slot === query.slot) { this.dismiss(book); this.context.changed(book); }
      return;
    }
    const provider = this.catalog.get(providerId(query.owner, query.renderer));
    if (!provider || !book.visible || model.run || !Number.isInteger(query.index) || query.index < 0 || !this.options.mount)
      throw new Error('La salida interactiva no está disponible.');
    const { owner, renderer, dir } = provider;
    const output = parseBook(model.content).cells.find(cell => cell.id === query.cell)?.outputs?.[query.index];
    const item = output?.items.find(candidate => renderer.mimeTypes.includes(candidate.mime));
    if (!output || !item) throw new Error('El formato de salida no es compatible.');
    let messaging = provider.host && renderer.requiresMessaging !== 'never';
    if (messaging) {
      try { await this.options.activate(owner, 'onRenderer:' + renderer.id); }
      catch {
        if (renderer.requiresMessaging === 'always') throw new Error('No se pudo activar la extensión de salida.');
        messaging = false;
      }
    }
    if (!this.context.current(book) || !book.visible || this.catalog.get(providerId(owner, renderer.id)) !== provider)
      throw new Error('La sesión terminó.');
    this.dismiss(book);
    if (this.slots.size >= 8) throw new Error('Cierra otra vista de salida para continuar.');
    const id = ++this.sequence;
    const slot: Slot = {
      book, provider, messaging, messages: 0, payload: JSON.stringify(output), source: model.content,
    };
    model.view = { slot: id, cell: query.cell, index: query.index, owner, label: renderer.displayName,
      mime: item.mime, height: 90, loading: true };
    this.slots.set(model.key, slot);
    const token = random(), nonce = random();
    const source = JSON.stringify({ module: '/resource' + pathToFileURL(path.join(dir, renderer.entrypoint)).pathname,
      id: token, mime: item.mime, data: item.base64, metadata: output.metadata ?? {}, messaging });
    const live = () => this.live(slot);
    const scope = { owner, dir, workspace: dir, options: { scripts: true, forms: false, retain: false, commands: [], roots: [dir] } };
    try {
      slot.timer = setTimeout(() => this.fail(slot), 15000);
      slot.surface = this.options.mount({
        client: book.client, token, nonce, scripts: true, html: rendererPage(nonce), live,
        resource: file => webResource({ fs: this.options.fs, authorise: (id, target) =>
          this.options.authorise(id, target, 'read') }, scope, file, live),
        ready() {}, fail: () => this.fail(slot), state: () => source, save() {}, link() {},
        message: text => this.receive(slot, text),
        shortcut: action => this.options.shortcut?.(book.client, model.key, action),
      });
      this.context.changed(book);
    } catch { this.fail(slot); }
  }

  layout(client: number, input: OutputLayout, w: number, h: number) {
    const slot = this.slots.get(input?.key);
    if (!slot || !this.live(slot) || slot.book.client !== client || slot.book.model.view?.slot !== input.slot) return false;
    slot.bounds = input.bounds && readBounds(input.bounds, w, h);
    slot.surface?.layout(slot.book.model.view.loading ? undefined : slot.bounds);
    return true;
  }

  private receive(slot: Slot, text: string) {
    const view = slot.book.model.view;
    if (!view || !this.live(slot) || !webJSON(text)) return;
    const value = JSON.parse(text);
    if (value?.kind === 'error') return this.fail(slot);
    if (value?.kind === 'ready') {
      clearTimeout(slot.timer);
      const height = Number.isSafeInteger(value.height) ? Math.max(48, Math.min(420, value.height)) : 100;
      if (view.loading || view.height !== height) {
        view.height = height;
        view.loading = false;
        slot.surface?.layout(slot.bounds);
        this.context.changed(slot.book);
      }
    } else if (value?.kind === 'message' && slot.messaging && slot.messages < 16) {
      const message = JSON.stringify(value.message);
      if (!webJSON(message, 256 * 1024)) return;
      slot.messages++;
      void this.options.send(slot.provider.owner, { key: slot.book.model.key, action: 'renderer',
        renderer: slot.provider.renderer.id, message }).catch(() => {}).finally(() => slot.messages--);
    }
  }

  post(owner: string, query: OutputMessage) {
    if (!webJSON(query.message, 256 * 1024)) return false;
    let sent = false;
    for (const slot of this.slots.values()) {
      if (query.key !== undefined && query.key !== slot.book.model.key) continue;
      if (this.live(slot) && slot.messaging && slot.surface && slot.provider.owner === owner &&
        slot.provider.renderer.id === query.renderer) {
        slot.surface.post(JSON.stringify({ kind: 'message', message: JSON.parse(query.message) }));
        sent = true;
      }
    }
    return sent;
  }
}
