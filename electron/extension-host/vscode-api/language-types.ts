import type { Range, Uri } from './primitives';
import type { TextEdit } from './workspace-edit';

export const CompletionItemKind = Object.freeze({
  Text: 0, Method: 1, Function: 2, Constructor: 3, Field: 4, Variable: 5,
  Class: 6, Interface: 7, Module: 8, Property: 9, Unit: 10, Value: 11,
  Enum: 12, Keyword: 13, Snippet: 14, Color: 15, File: 16, Reference: 17,
  Folder: 18, EnumMember: 19, Constant: 20, Struct: 21, Event: 22, Operator: 23,
  TypeParameter: 24, User: 25, Issue: 26,
});
export const CompletionItemTag = Object.freeze({ Deprecated: 1 });
export const CompletionTriggerKind = Object.freeze({ Invoke: 0, TriggerCharacter: 1, TriggerForIncompleteCompletions: 2 });
export const SignatureHelpTriggerKind = Object.freeze({ Invoke: 1, TriggerCharacter: 2, ContentChange: 3 });

export class MarkdownString {
  isTrusted: boolean | { enabledCommands: string[] } = false;
  supportHtml = false;
  baseUri?: Uri;
  constructor(public value = '', public supportThemeIcons = false) {}
  appendText(text: string) {
    this.value += text.replace(/[\\_*{}[\]()#+\-.!~>]/g, '\\$&').replace(/\n/g, '  \n');
    return this;
  }
  appendMarkdown(markdown: string) { this.value += markdown; return this; }
  appendCodeblock(value: string, language = '') {
    const longest = Math.max(2, ...(value.match(/\x60+/g) || []).slice(0, 2048).map(run => run.length));
    const fence = '\x60'.repeat(longest + 1);
    this.value += '\n' + fence + language.replace(/\W/g, '') + '\n' + value + '\n' + fence + '\n';
    return this;
  }
}

export class SnippetString {
  private next = 1;
  constructor(public value = '') {}
  appendText(text: string) { this.value += text.replace(/[\\$}]/g, '\\$&'); return this; }
  appendTabstop(index = this.next++) { this.value += '$' + index; return this; }
  appendPlaceholder(value: string | ((child: SnippetString) => void), index = this.next++) {
    const child = new SnippetString();
    child.next = this.next;
    if (typeof value === 'function') value(child);
    else child.appendText(value);
    this.next = child.next;
    this.value += '$' + '{' + index + ':' + child.value + '}';
    return this;
  }
  appendChoice(items: string[], index = this.next++) {
    this.value += '$' + '{' + index + '|' + items.map(value => value.replace(/[\\|,]/g, '\\$&')).join(',') + '|}';
    return this;
  }
  appendVariable(name: string, fallback?: string | ((child: SnippetString) => void)) {
    const child = new SnippetString();
    if (typeof fallback === 'function') fallback(child);
    else if (fallback !== undefined) child.appendText(fallback);
    this.value += '$' + '{' + name + (fallback !== undefined ? ':' + child.value : '') + '}';
    return this;
  }
}

export class Hover {
  contents: (string | MarkdownString)[];
  constructor(contents: string | MarkdownString | (string | MarkdownString)[], public range?: Range) {
    this.contents = Array.isArray(contents) ? contents : [contents];
  }
}

export class CompletionItem {
  tags?: number[];
  keepWhitespace?: boolean;
  detail?: string;
  documentation?: string | MarkdownString;
  insertText?: string | SnippetString;
  range?: Range | { inserting: Range; replacing: Range };
  textEdit?: TextEdit;
  additionalTextEdits?: TextEdit[];
  sortText?: string;
  filterText?: string;
  preselect?: boolean;
  commitCharacters?: string[];
  constructor(public label: string | { label: string; detail?: string; description?: string }, public kind?: number) {}
}

export class CompletionList {
  constructor(public items: CompletionItem[] = [], public isIncomplete = false) {}
}

export class ParameterInformation {
  constructor(public label: string | [number, number], public documentation?: string | MarkdownString) {}
}
export class SignatureInformation {
  parameters: ParameterInformation[] = [];
  activeParameter?: number;
  constructor(public label: string, public documentation?: string | MarkdownString) {}
}
export class SignatureHelp {
  signatures: SignatureInformation[] = [];
  activeSignature = 0;
  activeParameter = 0;
}
