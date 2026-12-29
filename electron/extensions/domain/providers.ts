import { projectKinds, type ProjectKind, type ProjectSymbol, type Relation } from './project-symbols';
import type { PasteInput, PasteChoice, PasteSupport } from './paste';
import type { SemanticResult, TokenLegend } from './semantic-tokens';
import type { DocumentOutputs, RGBA } from './document-features';
import { locationKinds, type NavigationOutputs, type RevealQuery } from './navigation';
import type { Span } from './diagnostics';
import type { TextEditPayload } from './text-edits';

export const providerKinds = [
  'semantic', 'semanticRange', 'paste', 'links', 'colors', 'inlays', 'linked',
  ...locationKinds, ...projectKinds, 'highlights', 'symbols', 'folding', 'selections', 'rename',
  'format', 'rangeFormat', 'typeFormat', 'hover', 'completion', 'signature', 'actions', 'lenses',
] as const;
export type ProviderKind = typeof providerKinds[number];

export interface DocumentFilter {
  language?: string;
  scheme?: string;
  pattern?: { base?: string; pattern: string };
  notebookType?: string;
}
export type ProviderDefinition = {
  id: number;
  kind: ProviderKind;
  filters: DocumentFilter[];
  triggers: string[];
  retriggers: string[];
  paste?: PasteSupport;
  actionKinds?: string[];
  legend?: TokenLegend;
};
export type ProviderChange = { op: 'register'; definition: ProviderDefinition } | { op: 'dispose' | 'refresh'; id: number };
export type RegisteredProvider = ProviderDefinition & { owner: string; key: number };
export interface ProviderSnapshot {
  revision: number;
  providers: RegisteredProvider[];
}
export type ProviderInput = {
  paste?: PasteInput;
  search?: string;
  relation?: Relation;
  previous?: string;
  newName?: string;
  color?: RGBA;
  resolve?: number;
  includeDeclaration?: boolean;
  positions?: { line: number; character: number }[];
  position?: { line: number; character: number };
  range?: Span;
  triggerCharacter?: string;
  triggerKind?: number;
  only?: string;
  retrigger?: boolean;
  options?: { insertSpaces: boolean; tabSize: number };
};
export type ProviderQuery = {
  key: number; requestId: number; uri: string; version: number; input: ProviderInput;
};
export type HostProviderQuery = Omit<ProviderQuery, 'key'> & { id: number };

export type Signature = {
  label: string; documentation?: string; activeParameter?: number;
  parameters: { label: string | [number, number]; documentation?: string }[];
};
export type Suggestion = {
  label: string; kind: number; detail?: string; documentation?: string;
  handle?: number; labelDetail?: string; description?: string; deprecated?: boolean;
  keepWhitespace?: boolean; replaceRange?: Span;
  text: string; snippet?: boolean; range?: Span; sortText?: string; filterText?: string;
  preselect?: boolean; additionalEdits?: TextEditPayload[]; commitCharacters?: string[];
};
export type ActionHandle = { handle: number; title: string; tooltip?: string };
export type ActionQuery = { key: number; handle: number; uri: string; version: number };
export type RenameSource = { uri: string; version: number; provider: number };
export type RenameResult =
  | { phase: 'location'; range: Span; placeholder: string }
  | { phase: 'edit'; handle: number; files: number; edits: number }
  | { phase: 'reject'; message: string };
export type ProviderOutputs = NavigationOutputs & Record<ProjectKind, ProjectSymbol[]> & DocumentOutputs & {
  paste: PasteChoice[];
  semantic: SemanticResult;
  semanticRange: SemanticResult;
  rename: RenameResult;
  actions: (ActionHandle & { kind?: string; preferred?: boolean; disabled?: string })[];
  lenses: (ActionHandle & { range: Span })[];
  format: TextEditPayload[];
  rangeFormat: TextEditPayload[];
  typeFormat: TextEditPayload[];
  hover: { contents: string[]; range?: Span };
  completion: { items: Suggestion[]; incomplete: boolean };
  signature: { signatures: Signature[]; activeSignature: number; activeParameter: number };
};
export type ProviderOutput = {
  [K in ProviderKind]: { kind: K; value: ProviderOutputs[K] }
}[ProviderKind];
export type ProvidersApi = {
  activateSymbols(): Promise<void>;
  snapshot(): Promise<ProviderSnapshot>;
  onChange(fn: (state: ProviderSnapshot) => void): { dispose(): void };
  provide(query: ProviderQuery): Promise<ProviderOutput | null>;
  invoke(query: ActionQuery): Promise<boolean>;
  reveal(query: RevealQuery): Promise<string | null>;
  cancel(requestId: number): void;
  languages(ids: string[]): void;
};
