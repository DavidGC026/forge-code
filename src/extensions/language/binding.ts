import { nextTicket } from './tickets.ts';
import { virtualScheme } from '../../../electron/extensions/domain/virtual-documents.ts';
import type * as Monaco from 'monaco-editor';
import type { RevealQuery } from '../../../electron/extensions/domain/navigation';
import type { Span } from '../../../electron/extensions/domain/diagnostics';
import type { TextEditPayload } from '../../../electron/extensions/domain/text-edits';
import type { ProviderKind, ProviderInput, ProviderOutputs, ProvidersApi, RegisteredProvider } from '../../../electron/extensions/domain/providers';
import type { DocumentSyncService } from '../documentSync';

export type MonacoApi = typeof Monaco;
type Source = Pick<DocumentSyncService, 'tracked' | 'revisionFor'>;
export const toPosition = (p: Monaco.IPosition) => ({ line: p.lineNumber - 1, character: p.column - 1 });
export const toSpan = (r: Monaco.IRange): Span => ({
  startLine: r.startLineNumber - 1, startCharacter: r.startColumn - 1,
  endLine: r.endLineNumber - 1, endCharacter: r.endColumn - 1,
});
export const rangeOf = (r: Span): Monaco.IRange => ({
  startLineNumber: r.startLine + 1, startColumn: r.startCharacter + 1,
  endLineNumber: r.endLine + 1, endColumn: r.endCharacter + 1,
});
export const textEdit = (edit: TextEditPayload) => ({ range: rangeOf(edit), text: edit.newText });
export const markdown = (value: string): Monaco.IMarkdownString => ({
  value: value.replace(/!\[/g, '['), isTrusted: false, supportHtml: false,
});

export { nextTicket } from './tickets.ts';
export class ProviderBinding {
  readonly selector: Monaco.languages.LanguageSelector;
  private pending = new Map<number, () => void>();
  private active = true;
  private references = new Map<string, { query: RevealQuery; ranges: Span[]; localVersion: number }>();
  private commands = new Map<number, () => Promise<boolean>>();
  constructor(
    readonly monaco: MonacoApi,
    readonly entry: RegisteredProvider,
    private readonly api: ProvidersApi,
    private readonly docs: Source,
  ) {
    this.selector = entry.filters.filter(f => !f.notebookType).map(f => ({
      language: f.language, scheme: f.scheme,
      // Monaco loads its own formatters asynchronously. Prefer a matching
      // extension even if a built-in worker finishes registering later.
      exclusive: entry.kind === 'format' || entry.kind === 'rangeFormat' || entry.kind === 'typeFormat',
      pattern: f.pattern?.base ? { base: f.pattern.base, pattern: f.pattern.pattern } : f.pattern?.pattern,
    }));
  }

  async request<K extends ProviderKind>(
    kind: K, model: Monaco.editor.ITextModel, token: Monaco.CancellationToken, input: ProviderInput,
  ): Promise<ProviderOutputs[K] | null> {
    if (!this.active || model.isDisposed() || token.isCancellationRequested) return null;
    const resource = model.uri.toString();
    const uri = this.docs.tracked.find(file => this.resource(file).toString() === resource);
    if (!uri) return null;
    const localVersion = model.getVersionId();
    const version = this.docs.revisionFor(uri, model.getValue());
    if (version === undefined) return null;
    const requestId = nextTicket();
    const cancel = () => {
      if (this.pending.delete(requestId)) this.api.cancel(requestId);
    };
    this.pending.set(requestId, cancel);
    const listeners = [
      token.onCancellationRequested(cancel),
      model.onDidChangeContent(cancel),
      model.onWillDispose(cancel),
    ];
    try {
      const result = await this.api.provide({ key: this.entry.key, uri, version, requestId, input });
      if (!this.pending.has(requestId) || model.isDisposed() || model.getVersionId() !== localVersion ||
          token.isCancellationRequested || result?.kind !== kind) return null;
      if (result.kind === 'links' || result.kind === 'references' || result.kind === 'definition' || result.kind === 'declaration' ||
          result.kind === 'implementation' || result.kind === 'typeDefinition') {
        const current = new Set<string>();
        for (const { uri: target, range, selection } of result.value) {
          if (!target || (target === uri && result.kind !== 'links')) continue;
          const key = resource + '\n' + this.resource(target).toString();
          if (!current.has(key)) {
            current.add(key);
            if (this.references.size >= 2048) this.references.delete(this.references.keys().next().value!);
            this.references.set(key, { query: { key: this.entry.key, uri, version, target }, ranges: [], localVersion });
          }
          this.references.get(key)?.ranges.push(selection ?? range);
        }
      }
      const actions = result.kind === 'rename' && result.value.phase === 'edit' ? [result.value]
        : result.kind === 'actions' || result.kind === 'lenses' ? result.value : [];
      if (actions.length) {
        for (const { handle } of actions) {
          if (this.commands.size >= 1024) this.commands.delete(this.commands.keys().next().value!);
          this.commands.set(handle, async () => {
            if (kind === 'rename') this.commands.delete(handle);
            if (!this.active || model.isDisposed() || model.getVersionId() !== localVersion) return false;
            return this.api.invoke({ key: this.entry.key, uri, version, handle });
          });
        }
      }
      return result.value as ProviderOutputs[K];
    } catch { return null; }
    finally {
      this.pending.delete(requestId);
      listeners.forEach(listener => listener.dispose());
    }
  }

  resource(path: string) {
    return path.includes('://') || virtualScheme(path) ? this.monaco.Uri.parse(path) : this.monaco.Uri.file(path);
  }

  async resolve(source: Monaco.Uri, target: Monaco.Uri) {
    const record = this.references.get(source.toString() + '\n' + target.toString());
    if (!this.active || !record) return null;
    const current = () => this.active && this.monaco.editor.getModel(source)?.getVersionId() === record.localVersion;
    if (!current()) return null;
    try {
      const path = await this.api.reveal(record.query);
      return current() && path ? { path, ranges: record.ranges } : null;
    } catch { return null; }
  }

  async invoke(handle: number) {
    try { return await this.commands.get(handle)?.() === true; }
    catch { return false; }
  }

  dispose() {
    this.active = false;
    this.commands.clear();
    this.references.clear();
    for (const cancel of this.pending.values()) cancel();
  }
}
