import { Location } from './diagnostics';
import { Range, Uri } from './primitives';

export const SymbolKind = Object.freeze({
  File: 0, Module: 1, Namespace: 2, Package: 3, Class: 4, Method: 5,
  Property: 6, Field: 7, Constructor: 8, Enum: 9, Interface: 10,
  Function: 11, Variable: 12, Constant: 13, String: 14, Number: 15,
  Boolean: 16, Array: 17, Object: 18, Key: 19, Null: 20, EnumMember: 21,
  Struct: 22, Event: 23, Operator: 24, TypeParameter: 25,
});
export const SymbolTag = Object.freeze({ Deprecated: 1 });
export const DocumentHighlightKind = Object.freeze({ Text: 0, Read: 1, Write: 2 });
export const FoldingRangeKind = Object.freeze({ Comment: 1, Imports: 2, Region: 3 });

export class SymbolInformation {
  tags?: number[];
  containerName: string;
  location: Location;
  constructor(public name: string, public kind: number, container: string | Range,
    location?: Location | Uri, containerName = '') {
    this.containerName = typeof container === 'string' ? container : containerName;
    this.location = typeof container === 'string' ? location as Location
      : new Location(location as Uri, container);
  }
}

export class DocumentSymbol {
  tags?: number[];
  children: DocumentSymbol[] = [];
  constructor(public name: string, public detail: string, public kind: number,
    public range: Range, public selectionRange: Range) {}
}

export class DocumentHighlight {
  constructor(public range: Range, public kind = DocumentHighlightKind.Text) {}
}

export class FoldingRange {
  constructor(public start: number, public end: number, public kind?: number) {}
}

export class SelectionRange {
  constructor(public range: Range, public parent?: SelectionRange) {}
}

export class CallHierarchyItem {
  tags?: number[];
  constructor(public kind: number, public name: string, public detail: string, public uri: Uri,
    public range: Range, public selectionRange: Range) {}
}

export class TypeHierarchyItem extends CallHierarchyItem {}

export class CallHierarchyIncomingCall {
  constructor(public from: CallHierarchyItem, public fromRanges: Range[]) {}
}

export class CallHierarchyOutgoingCall {
  constructor(public to: CallHierarchyItem, public fromRanges: Range[]) {}
}

export class LinkedEditingRanges {
  constructor(readonly ranges: Range[], readonly wordPattern?: RegExp) {}
}
