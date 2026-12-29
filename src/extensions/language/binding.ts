import type * as Monaco from 'monaco-editor';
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

let ticket = 1;
export class ProviderBinding {
  readonly selector: Monaco.languages.LanguageSelector;
  private pending = new Map<number, () => void>();
  private active = true;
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
    const uri = this.docs.tracked.find(file => this.monaco.Uri.parse(file).toString() === resource);
    if (!uri) return null;
    const localVersion = model.getVersionId();
    const version = this.docs.revisionFor(uri, model.getValue());
    if (version === undefined) return null;
    const requestId = ticket++;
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
      if (result.kind === 'actions' || result.kind === 'lenses') {
        for (const { handle } of result.value) {
          if (this.commands.size >= 1024) this.commands.delete(this.commands.keys().next().value!);
          this.commands.set(handle, async () => {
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

  async invoke(handle: number) {
    try { return await this.commands.get(handle)?.() === true; }
    catch { return false; }
  }

  dispose() {
    this.active = false;
    this.commands.clear();
    for (const cancel of this.pending.values()) cancel();
  }
}
