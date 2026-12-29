import type { WorkspaceEdit } from './workspace-edit';
import type { SnippetString } from './language-types';

export const DocumentPasteTriggerKind = Object.freeze({ Automatic: 0, PasteAs: 1 });

export class DocumentDropOrPasteEditKind {
  static readonly Empty = new DocumentDropOrPasteEditKind('');
  static readonly Text = new DocumentDropOrPasteEditKind('text');
  static readonly TextUpdateImports = new DocumentDropOrPasteEditKind('text.updateImports');

  constructor(readonly value: string) {}
  append(...parts: string[]) { return new DocumentDropOrPasteEditKind([this.value, ...parts].filter(Boolean).join('.')); }
  contains(other: DocumentDropOrPasteEditKind) {
    return !this.value || other.value === this.value || other.value.startsWith(this.value + '.');
  }
  intersects(other: DocumentDropOrPasteEditKind) { return this.contains(other) || other.contains(this); }
}

export class DocumentPasteEdit {
  additionalEdit?: WorkspaceEdit;
  yieldTo?: readonly DocumentDropOrPasteEditKind[];
  constructor(public insertText: string | SnippetString, public title: string, public kind: DocumentDropOrPasteEditKind) {}
}

export class DataTransferItem {
  constructor(readonly value: unknown) {}
  async asString(): Promise<string> { return typeof this.value === 'string' ? this.value : JSON.stringify(this.value) ?? ''; }
  asFile() { return undefined; }
}

export class DataTransfer {
  private readonly entries = new Map<string, DataTransferItem>();
  get(mime: string) { return this.entries.get(mime.toLowerCase()); }
  set(mime: string, item: DataTransferItem) { this.entries.set(mime.toLowerCase(), item); }
  forEach(callback: (item: DataTransferItem, type: string, data: DataTransfer) => void, thisArg?: unknown) {
    for (const [type, item] of this.entries) callback.call(thisArg, item, type, this);
  }
  [Symbol.iterator]() { return this.entries.entries(); }
}
