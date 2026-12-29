import { PasteProvider, pasteSupport, type PasteMetadata } from './paste-provider';
import type { PasteSupport } from '../extensions/domain/paste';
import { ProjectSymbols } from './project-symbols';
import type { ProjectKind } from '../extensions/domain/project-symbols';
import { SemanticSession } from './semantic-session';
import { validLegend, type TokenLegend } from '../extensions/domain/semantic-tokens';
import { DocumentFeatures } from './document-features';
import { renameRequest } from './rename-provider';
import { HostActions, type ActionPorts } from './host-actions';
import { asExtension } from './owner';
import { CancellationTokenSource, Disposable, Position, Range } from './vscode-api/primitives';
import type { CancellationToken } from './vscode-api/primitives';
import type { TextDocument } from './vscode-api/text-document';
import { compileSelector, match, normalizeSelector, type Selector } from './vscode-api/selectors';
import { serializeProviderOutput } from './vscode-api/language-output';
import type { HostProviderQuery, ProviderChange, ProviderInput, ProviderKind } from '../extensions/domain/providers';
import type { DocumentRegistry } from './document-registry';

interface Options extends ActionPorts {
  documents: DocumentRegistry;
  send(owner: string, message: ProviderChange): Promise<unknown>;
  warn(owner: string, message: string): void;
  languages(): Promise<string[]>;
}
type Provider = Record<string, unknown>;
type Registration = {
  owner: string;
  kind: ProviderKind;
  provider: Provider;
  legend?: TokenLegend;
  score: ReturnType<typeof compileSelector>;
  disposable: Disposable;
};
type Call = { id: number; owner: string; uri: string; source: CancellationTokenSource };

type SignatureTriggers = { triggerCharacters?: string[]; retriggerCharacters?: string[] };
type Register = (selector: Selector, provider: Provider, ...triggers: string[]) => Disposable;

const methods: Record<ProviderKind, string> = {
  paste: 'provideDocumentPasteEdits',
  semantic: 'provideDocumentSemanticTokens', semanticRange: 'provideDocumentRangeSemanticTokens',
  colors: 'provideDocumentColors', links: 'provideDocumentLinks', inlays: 'provideInlayHints',
  linked: 'provideLinkedEditingRanges', workspaceSymbols: 'provideWorkspaceSymbols',
  callHierarchy: 'prepareCallHierarchy', typeHierarchy: 'prepareTypeHierarchy',
  format: 'provideDocumentFormattingEdits', rangeFormat: 'provideDocumentRangeFormattingEdits',
  typeFormat: 'provideOnTypeFormattingEdits', hover: 'provideHover',
  completion: 'provideCompletionItems', signature: 'provideSignatureHelp',
  rename: 'provideRenameEdits', actions: 'provideCodeActions', lenses: 'provideCodeLenses',
  definition: 'provideDefinition', declaration: 'provideDeclaration', implementation: 'provideImplementation',
  typeDefinition: 'provideTypeDefinition', references: 'provideReferences', symbols: 'provideDocumentSymbols',
  highlights: 'provideDocumentHighlights', folding: 'provideFoldingRanges', selections: 'provideSelectionRanges',
};

type BasicKind = Exclude<ProviderKind, ProjectKind | 'paste' | 'semantic' | 'semanticRange' | 'links' | 'colors' | 'inlays' | 'linked' | 'rename'>;
function argumentsFor(kind: BasicKind, doc: TextDocument, input: ProviderInput, token: CancellationToken) {
  const position = input.position && new Position(input.position.line, input.position.character);
  const range = input.range;
  const options = input.options ?? { insertSpaces: true, tabSize: 4 };
  switch (kind) {
    case 'symbols':
    case 'lenses': return [doc, token];
    case 'definition':
    case 'declaration':
    case 'typeDefinition':
    case 'implementation':
    case 'highlights': return [doc, position, token];
    case 'references': return [doc, position, { includeDeclaration: !!input.includeDeclaration }, token];
    case 'folding': return [doc, {}, token];
    case 'selections': return [doc, input.positions?.map(p => new Position(p.line, p.character)), token];
    case 'actions': throw new Error('Las acciones requieren diagnósticos.');
    case 'format': return [doc, options, token];
    case 'rangeFormat': return [doc, range && new Range(range.startLine, range.startCharacter,
      range.endLine, range.endCharacter), options, token];
    case 'typeFormat': return [doc, position, input.triggerCharacter, options, token];
    case 'hover': return [doc, position, token];
    case 'completion': return [doc, position, token, {
      triggerKind: input.triggerKind ?? 0, triggerCharacter: input.triggerCharacter,
    }];
    case 'signature': return [doc, position, token, {
      triggerKind: input.triggerKind ?? 1, triggerCharacter: input.triggerCharacter, isRetrigger: !!input.retrigger,
    }];
  }
}

export class LanguageProviders {
  private sequence = 1;
  private registrations = new Map<number, Registration>();
  private pending = new Map<number, Call>();

  private readonly paste = new PasteProvider();
  private readonly project = new ProjectSymbols();
  private readonly semantic = new SemanticSession();
  private readonly features = new DocumentFeatures();
  readonly actions: HostActions;

  constructor(private readonly options: Options) {
    this.actions = new HostActions(options.documents, options);
    const changed = (doc: TextDocument) => {
      this.paste.release(entry => entry.document === doc);
      this.project.release(entry => entry.document === doc);
      this.features.release(entry => entry.document === doc);
      this.actions.release(call => call.document === doc);
      for (const entry of this.pending.values()) if (entry.uri === doc.fileName) entry.source.cancel();
    };
    options.documents.onDidChangeTextDocument(e => changed(e.document));
    options.documents.onDidCloseTextDocument(doc => {
      changed(doc);
      this.semantic.release(entry => entry.doc === doc);
    });
  }

  api(owner: string) {
    const register = (kind: ProviderKind): Register =>
      (selector, provider, ...triggers) => this.register(owner, kind, selector, provider, triggers);
    const semantic = (kind: 'semantic' | 'semanticRange') =>
      (selector: Selector, provider: Provider, legend: TokenLegend) => {
        if (!validLegend(legend)) throw new TypeError('Leyenda semántica inválida.');
        return this.register(owner, kind, selector, provider, [], [], undefined,
          { tokenTypes: [...legend.tokenTypes], tokenModifiers: [...legend.tokenModifiers] });
      };
    return {
      match,
      registerDocumentSemanticTokensProvider: semantic('semantic'),
      registerDocumentRangeSemanticTokensProvider: semantic('semanticRange'),
      getLanguages: () => this.options.languages(),
      registerDocumentFormattingEditProvider: register('format'),
      registerDocumentRangeFormattingEditProvider: register('rangeFormat'),
      registerOnTypeFormattingEditProvider: register('typeFormat'),
      registerDocumentLinkProvider: register('links'),
      registerColorProvider: register('colors'),
      registerInlayHintsProvider: register('inlays'),
      registerLinkedEditingRangeProvider: register('linked'),
      registerRenameProvider: register('rename'),
      registerDefinitionProvider: register('definition'),
      registerDeclarationProvider: register('declaration'),
      registerTypeDefinitionProvider: register('typeDefinition'),
      registerImplementationProvider: register('implementation'),
      registerReferenceProvider: register('references'),
      registerDocumentPasteEditProvider: (selector: Selector, provider: Provider, metadata: PasteMetadata = {}) => {
        const info = pasteSupport(provider, metadata);
        if (!info.prepare && !info.provide) {
          this.options.warn(owner, 'El proveedor de pegado requiere formatos distintos de texto.');
          return new Disposable(() => undefined);
        }
        return this.register(owner, 'paste', selector, provider, [], [], undefined, undefined, info);
      },
      registerWorkspaceSymbolProvider: (provider: Provider) => this.register(owner, 'workspaceSymbols', '*', provider),
      registerCallHierarchyProvider: register('callHierarchy'),
      registerTypeHierarchyProvider: register('typeHierarchy'),
      registerDocumentSymbolProvider: register('symbols'),
      registerDocumentHighlightProvider: register('highlights'),
      registerFoldingRangeProvider: register('folding'),
      registerSelectionRangeProvider: register('selections'),
      registerHoverProvider: register('hover'),
      registerCodeLensProvider: register('lenses'),
      registerCodeActionsProvider: (selector: Selector, provider: Provider,
        metadata?: { providedCodeActionKinds?: { value: string }[] }) =>
        this.register(owner, 'actions', selector, provider, [], [], metadata?.providedCodeActionKinds?.map(k => k.value)),
      registerCompletionItemProvider: register('completion'),
      registerSignatureHelpProvider: (selector: Selector, provider: Provider, ...args: [SignatureTriggers] | string[]) => {
        const first = args[0];
        return typeof first === 'object'
          ? this.register(owner, 'signature', selector, provider, first.triggerCharacters ?? [], first.retriggerCharacters)
          : this.register(owner, 'signature', selector, provider, args as string[]);
      },
    };
  }

  private register(owner: string, kind: ProviderKind, selector: Selector, provider: Provider,
    triggers: string[] = [], retriggers: string[] = [], actionKinds?: string[], legend?: TokenLegend, paste?: PasteSupport) {
    if (!paste?.prepare && typeof provider?.[methods[kind]] !== 'function') throw new TypeError('Proveedor de lenguaje inválido.');
    if (this.registrations.size >= 1024) throw new RangeError('Demasiados proveedores de lenguaje.');
    const filters = normalizeSelector(selector);
    const score = compileSelector(filters);
    const id = this.sequence++;
    let changes: Disposable | undefined;
    const disposable = new Disposable(() => {
      if (!this.registrations.delete(id)) return;
      changes?.dispose();
      this.actions.release(call => call.id === id);
      this.paste.release(entry => entry.id === id);
      this.project.release(entry => entry.id === id);
      this.features.release(entry => entry.id === id);
      this.semantic.release(entry => entry.provider === id);
      for (const call of this.pending.values()) if (call.id === id) call.source.cancel();
      void this.options.send(owner, { op: 'dispose', id }).catch(() => undefined);
    });
    const refresh = kind === 'semantic' || kind === 'semanticRange' ? provider.onDidChangeSemanticTokens
      : kind === 'lenses' ? provider.onDidChangeCodeLenses
      : kind === 'inlays' ? provider.onDidChangeInlayHints
      : kind === 'folding' ? provider.onDidChangeFoldingRanges : undefined;
    if (typeof refresh === 'function') {
      changes = refresh(() => {
        if (!this.registrations.has(id)) return;
        this.actions.release(call => call.id === id);
        this.project.release(entry => entry.id === id);
        this.features.release(entry => entry.id === id);
        this.semantic.release(entry => entry.provider === id);
        for (const call of this.pending.values()) if (call.id === id) call.source.cancel();
        void this.options.send(owner, { op: 'refresh', id }).catch(() => undefined);
      });
    }
    this.registrations.set(id, { owner, kind, provider, score, disposable, legend });
    void this.options.send(owner, { op: 'register', definition: { id, kind, filters, triggers, retriggers, actionKinds, legend, ...(paste && { paste }) } })
      .catch(() => {
        this.registrations.delete(id);
        changes?.dispose();
        this.options.warn(owner, 'Forge rechazó el proveedor de lenguaje ' + kind + '.');
      });
    return disposable;
  }

  async provide(owner: string, query: HostProviderQuery) {
    const { id, requestId, uri, version, input } = query;
    const entry = this.registrations.get(id);
    const document = this.options.documents.get(uri);
    if (!entry || entry.owner !== owner || this.pending.has(requestId)) return null;
    if (entry.kind === 'workspaceSymbols' && (uri !== '' || version !== 0)) return null;
    const source = new CancellationTokenSource();
    this.pending.set(requestId, { id, uri, owner, source });
    const cancelled = new Promise<null>(resolve => source.token.onCancellationRequested(() => resolve(null)));
    try {
      const method = entry.provider[methods[entry.kind]] as (...args: unknown[]) => unknown;
      const { kind } = entry;
      if (kind === 'workspaceSymbols') {
        return await Promise.race([cancelled, asExtension(owner, () =>
          this.project.provide(kind, entry.provider, query, undefined, source.token))]);
      }
      if (!document || document.version !== version || !entry.score(document)) return null;
      if (kind === 'paste') {
        return await Promise.race([cancelled, asExtension(owner, () =>
          this.paste.provide(entry.provider, query, document, source.token))]);
      }
      if (kind === 'callHierarchy' || kind === 'typeHierarchy') {
        return await Promise.race([cancelled, asExtension(owner, () =>
          this.project.provide(kind, entry.provider, query, document, source.token))]);
      }
      if (kind === 'completion' && input.resolve !== undefined) {
        return await Promise.race([cancelled, asExtension(owner, () =>
          this.features.resolveCompletion(entry.provider, query, document, source.token))]);
      }
      if (kind === 'semantic' || kind === 'semanticRange') {
        return await Promise.race([cancelled, asExtension(owner, () => this.semantic.provide(
          kind, entry.provider, entry.legend!, query, document, source.token,
        ))]);
      }
      if (kind === 'colors' || kind === 'links' || kind === 'inlays' || kind === 'linked') {
        return await Promise.race([cancelled, asExtension(owner, () => this.features.provide(
          kind, entry.provider, query, document, source.token,
        ))]);
      }
      const versions = new Map<string, number | null>();
      if (kind === 'actions' || (kind === 'rename' && input.newName !== undefined)) {
        for (const doc of this.options.documents.textDocuments) {
          versions.set(doc.fileName, this.options.documents.openVersion(doc.fileName));
        }
      }
      if (kind === 'rename') {
        const result = await Promise.race([cancelled, asExtension(owner, () => renameRequest(
          entry.provider, query, document, source.token, edit => this.actions.rename(owner, query, document, edit, versions),
        ))]);
        return source.token.isCancellationRequested || document.isClosed || version !== document.version ? null : result;
      }
      const span = input.range;
      const range = span && new Range(span.startLine, span.startCharacter, span.endLine, span.endCharacter);
      const args = kind === 'actions' && range
        ? [document, range, this.actions.context(document, range, query), source.token]
        : argumentsFor(kind, document, input, source.token);
      const result = await Promise.race([cancelled, asExtension(owner, () => method.apply(entry.provider, args))]);
      if (source.token.isCancellationRequested || document.isClosed || version !== document.version) return null;
      if (kind === 'actions' || kind === 'lenses') {
        return await Promise.race([cancelled, asExtension(owner, () => this.actions.collect(
          kind, owner, entry.provider, document, query, result, source.token, versions))]);
      }
      if (kind === 'completion' && typeof entry.provider.resolveCompletionItem === 'function') {
        return this.features.completion(query, document, result);
      }
      return serializeProviderOutput(entry.kind, result, uri);
    } catch (err) {
      if (!source.token.isCancellationRequested && (err as Error)?.name !== 'Canceled') {
        this.options.warn(owner, 'Falló el proveedor de lenguaje ' + entry.kind + '.');
      }
      return null;
    } finally {
      source.dispose();
      this.pending.delete(requestId);
    }
  }

  cancel(owner: string, requestId: number) {
    const call = this.pending.get(requestId);
    if (call?.owner === owner) call.source.cancel();
  }

  release(owner?: string) {
    for (const registration of this.registrations.values()) {
      if (!owner || registration.owner === owner) registration.disposable.dispose();
    }
  }
}
