import type { Diagnostic, Location } from './diagnostics';
import type { MarkdownString } from './language-types';
import type { Position, Range, Uri } from './primitives';
import type { TextEdit, WorkspaceEdit } from './workspace-edit';

export type Command = { title: string; command: string; tooltip?: string; arguments?: unknown[] };
export const CodeActionTriggerKind = Object.freeze({ Invoke: 1, Automatic: 2 });
export const InlayHintKind = Object.freeze({ Type: 1, Parameter: 2 });

export class CodeActionKind {
  static readonly Empty = new CodeActionKind('');
  static readonly QuickFix = new CodeActionKind('quickfix');
  static readonly Refactor = new CodeActionKind('refactor');
  static readonly RefactorExtract = new CodeActionKind('refactor.extract');
  static readonly RefactorInline = new CodeActionKind('refactor.inline');
  static readonly RefactorMove = new CodeActionKind('refactor.move');
  static readonly RefactorRewrite = new CodeActionKind('refactor.rewrite');
  static readonly Source = new CodeActionKind('source');
  static readonly SourceOrganizeImports = new CodeActionKind('source.organizeImports');
  static readonly SourceFixAll = new CodeActionKind('source.fixAll');
  static readonly Notebook = new CodeActionKind('notebook');

  constructor(readonly value: string) {}
  append(part: string) { return new CodeActionKind(this.value ? this.value + '.' + part : part); }
  contains(other: CodeActionKind): boolean {
    return !this.value || other.value === this.value || other.value.startsWith(this.value + '.');
  }
  intersects(other: CodeActionKind) { return this.contains(other) || other.contains(this); }
}

export class CodeAction {
  edit?: WorkspaceEdit;
  diagnostics?: Diagnostic[];
  command?: Command;
  isPreferred?: boolean;
  disabled?: { reason: string };
  constructor(public title: string, public kind?: CodeActionKind) {}
}

export class CodeLens {
  constructor(public range: Range, public command?: Command) {}
  get isResolved() { return !!this.command; }
}

export class DocumentLink {
  tooltip?: string;
  constructor(public range: Range, public target?: Uri) {}
}

export class InlayHintLabelPart {
  tooltip?: string | MarkdownString;
  location?: Location;
  command?: Command;
  constructor(public value: string) {}
}

export class InlayHint {
  textEdits?: TextEdit[];
  tooltip?: string | MarkdownString;
  paddingLeft?: boolean;
  paddingRight?: boolean;
  constructor(public position: Position, public label: string | InlayHintLabelPart[], public kind?: number) {}
}

export class Color {
  constructor(readonly red: number, readonly green: number, readonly blue: number, readonly alpha: number) {}
}
export class ColorInformation {
  constructor(public range: Range, public color: Color) {}
}
export class ColorPresentation {
  textEdit?: TextEdit;
  additionalTextEdits?: TextEdit[];
  constructor(public label: string) {}
}
