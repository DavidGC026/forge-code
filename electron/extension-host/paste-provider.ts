import type { HostProviderQuery, ProviderOutput } from '../extensions/domain/providers';
import type { PasteChoice, PasteSupport } from '../extensions/domain/paste';
import { validPasteChoices } from '../extensions/domain/paste';
import { applyTextEdits } from '../extensions/domain/text-edits';
import { DataTransfer, DataTransferItem, type DocumentPasteEdit } from './vscode-api/paste-types';
import { Range, type CancellationToken } from './vscode-api/primitives';
import type { TextDocument } from './vscode-api/text-document';
import { WorkspaceEdit } from './vscode-api/workspace-edit';

type Source = Record<string, unknown>;
type Scope = { id: number; document: TextDocument; version: number };
type Held = Scope & { edit: DocumentPasteEdit };
type Prepared = Scope & { copyId: string; transfer: DataTransfer; expires: number };
export type PasteMetadata = { providedPasteEditKinds?: { value: string }[]; pasteMimeTypes?: string[]; copyMimeTypes?: string[] };

export function pasteSupport(provider: Source, metadata: PasteMetadata): PasteSupport {
  const text = !metadata.pasteMimeTypes || metadata.pasteMimeTypes.some(mime =>
    ['text/plain', 'text/*', '*/*', 'text', 'vscode-editor-data'].includes(mime.toLowerCase()) ||
    metadata.copyMimeTypes?.includes(mime));
  return {
    prepare: typeof provider.prepareDocumentPaste === 'function',
    provide: !!text && typeof provider.provideDocumentPasteEdits === 'function',
    kinds: (metadata.providedPasteEditKinds ?? []).map(kind => kind.value),
  };
}

function choice(item: DocumentPasteEdit, document: TextDocument): PasteChoice | null {
  const snippet = typeof item?.insertText !== 'string';
  const text = typeof item?.insertText === 'string' ? item.insertText : item?.insertText?.value;
  if (typeof text !== 'string') return null;
  const row: PasteChoice = {
    text, snippet, title: item.title || 'Pegar con extensión', kind: item.kind?.value ?? 'text',
    yieldTo: item.yieldTo?.map(kind => kind.value),
  };
  if (item.additionalEdit !== undefined) {
    if (!(item.additionalEdit instanceof WorkspaceEdit)) return null;
    const { files } = item.additionalEdit.serialize(() => document.version);
    if (files.some(file => file.uri !== document.fileName)) return null;
    const edits = files.flatMap(file => file.edits);
    if (edits.length) row.additional = edits;
  }
  if (!validPasteChoices([row]) || (!text && !row.additional)) return null;
  if (row.additional && (snippet || !applyTextEdits(document.getText(), row.additional).ok)) return null;
  return row;
}

export class PasteProvider {
  private held = new Map<number, Held>();
  private prepared = new Map<number, Prepared>();
  private next = 1;

  release(test: (entry: Scope) => boolean) {
    for (const [id, entry] of this.held) if (test(entry)) this.held.delete(id);
    for (const [id, entry] of this.prepared) if (test(entry)) this.prepared.delete(id);
  }

  async provide(provider: Source, query: HostProviderQuery, document: TextDocument,
    token: CancellationToken): Promise<ProviderOutput | null> {
    const { id, version, input: { paste, resolve } } = query;
    const current = () => !token.isCancellationRequested && !document.isClosed && document.version === version;
    const invoke = (method: string, ...args: unknown[]) => {
      const fn = provider[method];
      if (typeof fn === 'function') return fn.call(provider, ...args, token);
    };
    if (resolve !== undefined) {
      const saved = this.held.get(resolve);
      if (!saved || saved.id !== id || saved.version !== version || saved.document !== document) return null;
      this.held.delete(resolve);
      const edit = await invoke('resolveDocumentPasteEdit', saved.edit) ?? saved.edit;
      const row = current() && choice(edit, document);
      return row ? { kind: 'paste', value: [row] } : null;
    }
    if (!paste) return null;
    const { text, empty, copyId } = paste;
    const ranges = paste.ranges.map(r => new Range(r.startLine, r.startCharacter, r.endLine, r.endCharacter));
    const transfer = new DataTransfer();
    const saved = this.prepared.get(id);
    if (saved && (saved.expires < Date.now() || saved.copyId !== copyId)) this.prepared.delete(id);
    else if (saved && paste.phase === 'paste') {
      for (const [mime, value] of saved.transfer) transfer.set(mime, value);
    }
    transfer.set('text/plain', new DataTransferItem(text));
    if (empty !== undefined) transfer.set('vscode-editor-data', new DataTransferItem(JSON.stringify({ isFromEmptySelection: empty })));
    if (paste.phase === 'copy') {
      this.prepared.delete(id);
      await invoke('prepareDocumentPaste', document, ranges, transfer);
      if (!current()) return null;
      if (copyId) {
        const data = new DataTransfer();
        for (const [mime, item] of transfer) {
          if (mime !== 'text/plain' && mime !== 'vscode-editor-data') data.set(mime, item);
        }
        this.prepared.set(id, { id, document, version, transfer: data, copyId, expires: Date.now() + 120000 });
      }
      return { kind: 'paste', value: [] };
    }
    this.release(entry => 'edit' in entry && entry.id === id && entry.document === document);
    const result = await invoke('provideDocumentPasteEdits', document, ranges, transfer, { only: undefined, triggerKind: 0 });
    if (!current()) return null;
    const value: PasteChoice[] = [];
    for (const edit of (Array.isArray(result) ? result : [result]).slice(0, 32)) {
      const row = choice(edit, document);
      if (!row) continue;
      if (typeof provider.resolveDocumentPasteEdit === 'function') {
        if (this.held.size >= 256) this.held.delete(this.held.keys().next().value!);
        row.handle = this.next++;
        this.held.set(row.handle, { id, version, document, edit });
      }
      value.push(row);
    }
    return { kind: 'paste', value };
  }
}
