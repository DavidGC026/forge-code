import type { BookResult } from '../../extensions/domain/notebook-protocol';
import { viewType, webJSON } from '../../extensions/domain/webviews';
import type { FeaturePorts } from '../feature-ports';
import { EventEmitter } from '../vscode-api/primitives';
import type { NotebookEditor, NotebookEditors } from './editors';
import type { BookEntry } from './host';

type Message = { editor: NotebookEditor; message: unknown };

export class RendererMessaging {
  private channels = new Map<string, EventEmitter<Message>>();
  constructor(private ports: FeaturePorts, private editors: NotebookEditors, private books: Map<number, BookEntry>) {}
  create(owner: string, renderer: string) {
    if (!viewType(renderer) || this.channels.size >= 256) throw new Error('Identificador de salida no válido.');
    const key = JSON.stringify([owner, renderer]);
    let channel = this.channels.get(key);
    if (!channel) { channel = new EventEmitter<Message>(); this.channels.set(key, channel); }
    return {
      onDidReceiveMessage: channel.event,
      postMessage: async (value: unknown, editor?: NotebookEditor) => {
        if (this.channels.get(key) !== channel) return false;
        const book = editor ? [...this.books.values()].find(item => item.notebook === editor.notebook) : undefined;
        if (editor && (!book || this.editors.get(book) !== editor)) return false;
        const message = JSON.stringify(value);
        if (!webJSON(message, 256 * 1024)) return false;
        const result = await this.ports.send(owner, 'notebooks', { action: 'post', renderer, key: book?.key, message }) as BookResult;
        return !!result?.ok;
      },
    };
  }
  receive(owner: string, renderer: string, entry: BookEntry, message: string) {
    const channel = this.channels.get(JSON.stringify([owner, renderer]));
    if (!channel || !webJSON(message, 256 * 1024)) return false;
    channel.fire({ editor: this.editors.get(entry), message: JSON.parse(message) });
    return true;
  }
  release(owner?: string) {
    for (const [key, channel] of this.channels) {
      if (owner && owner !== JSON.parse(key)[0]) continue;
      this.channels.delete(key);
      channel.dispose();
    }
  }
}
