import type { HostProviderQuery, ProviderOutput, ProviderOutputs } from '../extensions/domain/providers';
import { asExtension } from './owner';
import { CancellationTokenSource, Range, type CancellationToken } from './vscode-api/primitives';
import { CodeActionKind, type CodeAction, type CodeLens, type Command } from './vscode-api/action-types';
import { span } from './vscode-api/language-output';
import type { Diagnostic } from './vscode-api/diagnostics';
import type { TextDocument } from './vscode-api/text-document';
import type { DocumentRegistry } from './document-registry';
import type { WorkspaceEdit } from './vscode-api/workspace-edit';

export interface ActionPorts {
  execute?(command: string, args: unknown[], owner: string): Promise<unknown>;
  apply?(owner: string, payload: ReturnType<WorkspaceEdit['serialize']>): Promise<boolean>;
  diagnostics?(uri: string): Diagnostic[];
}
type Source = Record<string, unknown>;
type Call = {
  id: number; owner: string; document: TextDocument; version: number;
  invoke: (token: CancellationToken) => Promise<boolean>;
  source?: CancellationTokenSource;
};
const name = (value: unknown) => typeof value === 'string' ? value.slice(0, 1024) : undefined;

/** Command arguments may contain functions, class instances or whole document
 * objects. The workbench sees an opaque ticket and the display text only. */
export class HostActions {
  private next = 1;
  private readonly calls = new Map<number, Call>();
  constructor(private readonly docs: DocumentRegistry, private readonly ports: ActionPorts) {}

  context(doc: TextDocument, range: Range, query: HostProviderQuery) {
    return {
      only: query.input.only ? new CodeActionKind(query.input.only) : undefined,
      diagnostics: (this.ports.diagnostics?.(doc.fileName) ?? []).filter(d => d.range.intersection(range)),
      triggerKind: query.input.triggerKind === 2 ? 2 : 1,
    };
  }

  private keep(call: Call) {
    if (this.calls.size >= 2048) {
      const handle = this.calls.keys().next().value!;
      this.calls.get(handle)?.source?.cancel();
      this.calls.delete(handle);
    }
    const handle = this.next++;
    this.calls.set(handle, call);
    return handle;
  }

  private async execute(owner: string, command: Command) {
    if (!this.ports.execute || typeof command.command !== 'string') return false;
    await this.ports.execute(command.command, command.arguments ?? [], owner);
    return true;
  }

  async collect(kind: 'actions' | 'lenses', owner: string, provider: Source, doc: TextDocument,
    query: HostProviderQuery, raw: unknown, token: CancellationToken, versions: Map<string, number>): Promise<ProviderOutput | null> {
    if (!Array.isArray(raw)) return null;
    const call = { id: query.id, owner, document: doc, version: query.version };
    if (kind === 'lenses') {
      const value: ProviderOutputs['lenses'] = [];
      for (let lens of raw.slice(0, 256) as CodeLens[]) {
        if (token.isCancellationRequested) return null;
        if (!lens?.command && typeof provider.resolveCodeLens === 'function') {
          lens = await provider.resolveCodeLens(lens, token) ?? lens;
        }
        if (token.isCancellationRequested) return null;
        const range = span(lens?.range);
        const command = lens?.command;
        const title = name(command?.title);
        if (!range || !command || !title) continue;
        const handle = this.keep({ ...call, invoke: async () => this.execute(owner, command) });
        value.push({ handle, title, range, tooltip: name(command.tooltip) });
      }
      return { kind, value };
    }
    const value: ProviderOutputs['actions'] = [];
    for (const candidate of raw.slice(0, 256) as (CodeAction | Command)[]) {
      const title = name(candidate?.title);
      if (!title) continue;
      const action = typeof candidate.command === 'string' ? { title, command: candidate as Command } : candidate as CodeAction;
      const actionKind = name(action.kind?.value);
      const only = query.input.only;
      if (only && (!actionKind || !(new CodeActionKind(only).contains(new CodeActionKind(actionKind))))) continue;
      const handle = this.keep({ ...call, invoke: async cancellation => {
        if (action.disabled) return false;
        let current = action;
        if (!current.edit && typeof provider.resolveCodeAction === 'function') {
          current = await provider.resolveCodeAction(current, cancellation) ?? current;
        }
        if (cancellation.isCancellationRequested || current.disabled || doc.isClosed || doc.version !== call.version) return false;
        if (current.edit) {
          const payload = current.edit.serialize(uri => versions.get(uri) ?? null);
          for (const file of payload.files) {
            if ((this.docs.get(file.uri)?.version ?? null) !== file.version) return false;
          }
          if (!await this.ports.apply?.(owner, payload)) return false;
        }
        return current.command ? this.execute(owner, current.command) : !!current.edit;
      } });
      value.push({ handle, title, kind: actionKind, preferred: action.isPreferred === true,
        disabled: name(action.disabled?.reason) });
    }
    return { kind, value };
  }

  async invoke(owner: string, handle: number, id: number) {
    const call = this.calls.get(handle);
    if (!call || call.owner !== owner || call.id !== id || call.source ||
        call.document.isClosed || call.document.version !== call.version) return false;
    const source = call.source = new CancellationTokenSource();
    try {
      return await asExtension(owner, () => call.invoke(source.token));
    } finally {
      source.dispose();
      call.source = undefined;
    }
  }

  release(test: (call: Call) => boolean) {
    for (const [handle, call] of this.calls) {
      if (!test(call)) continue;
      this.calls.delete(handle);
      call.source?.cancel();
    }
  }
}
