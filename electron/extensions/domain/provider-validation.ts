import { validProjectSymbols } from './project-symbols';
import { validPasteSupport, validPasteInput, validPasteChoices } from './paste';
import { validLegend, validSemanticResult, type TokenLegend } from './semantic-tokens';
import { ticket, validColor, validColors, validHint } from './document-features';
import { validTarget, validSymbols } from './navigation';
import { validSpan } from './diagnostics';
import { isTextEditPayload } from './text-edits';
import { providerKinds, type ProviderDefinition, type ProviderInput, type ProviderKind, type ProviderOutput } from './providers';
import { RpcError } from './rpc-protocol';

function invalid(): never {
  throw new RpcError('INVALID_PAYLOAD', 'Petición de lenguaje inválida.');
}
function names(values: string[]) {
  if (!Array.isArray(values) || values.length > 64 ||
      !values.every(s => typeof s === 'string' && s.length <= 32)) invalid();
  return [...new Set(values)];
}
function text(value: unknown, limit = 256) {
  if (value === undefined) return;
  if (typeof value !== 'string' || !value || value.length > limit) invalid();
  return value;
}
export function providerDefinition(value: ProviderDefinition): ProviderDefinition {
  if (!value || !Number.isSafeInteger(value.id) || value.id < 1 || !providerKinds.includes(value.kind) ||
    !Array.isArray(value.filters) || !value.filters.length || value.filters.length > 128) invalid();
  const filters = value.filters.map(filter => {
    if (!filter || typeof filter !== 'object') invalid();
    const language = text(filter.language);
    const scheme = text(filter.scheme);
    const notebookType = text(filter.notebookType);
    const pattern = filter.pattern && {
      pattern: text(filter.pattern.pattern, 1024) || invalid(), base: text(filter.pattern.base, 4096),
    };
    if (!language && !scheme && !pattern && !notebookType) invalid();
    return { language, scheme, pattern, notebookType };
  });
  let legend: TokenLegend | undefined;
  if (value.kind === 'semantic' || value.kind === 'semanticRange') {
    if (!validLegend(value.legend)) invalid();
    legend = { tokenTypes: [...value.legend.tokenTypes], tokenModifiers: [...value.legend.tokenModifiers] };
  }
  const paste = value.paste;
  if (value.kind === 'paste' ? !validPasteSupport(paste) : paste !== undefined) invalid();
  const actionKinds = value.actionKinds;
  if (actionKinds && (!Array.isArray(actionKinds) || actionKinds.length > 64 ||
      actionKinds.some(k => typeof k !== 'string' || k.length > 256))) invalid();
  return { id: value.id, kind: value.kind, filters, triggers: names(value.triggers),
    ...(paste && { paste: { provide: paste.provide, prepare: paste.prepare, kinds: [...paste.kinds] } }),
    retriggers: names(value.retriggers), actionKinds: actionKinds?.slice(), ...(legend && { legend }) };
}

export function validInput(kind: ProviderKind, input: ProviderInput) {
  if (!input || typeof input !== 'object') return false;
  const { position, options, range, triggerCharacter } = input;
  if (range && !validSpan(range)) return false;
  if (input.triggerKind !== undefined && (!Number.isInteger(input.triggerKind) ||
      input.triggerKind < 0 || input.triggerKind > 3)) return false;
  if (input.retrigger !== undefined && typeof input.retrigger !== 'boolean') return false;
  const validPosition = (p: NonNullable<ProviderInput['position']>) =>
    !!p && [p.line, p.character].every(n => Number.isSafeInteger(n) && n >= 0 && n < 0x7fffffff);
  if (position && !validPosition(position)) return false;
  if (input.includeDeclaration !== undefined && typeof input.includeDeclaration !== 'boolean') return false;
  if (input.resolve !== undefined && !ticket(input.resolve)) return false;
  if (kind === 'paste') return input.resolve === undefined ? validPasteInput(input.paste) : !input.paste;
  if (input.paste !== undefined) return false;
  if (kind === 'workspaceSymbols') return !input.relation && (input.resolve !== undefined
    ? input.search === undefined : typeof input.search === 'string' && input.search.length <= 512);
  if (input.search !== undefined) return false;
  if (kind === 'callHierarchy' || kind === 'typeHierarchy') {
    if (input.resolve === undefined) return !!position && input.relation === undefined;
    return !position && (kind === 'callHierarchy'
      ? input.relation === 'incoming' || input.relation === 'outgoing'
      : input.relation === 'supertypes' || input.relation === 'subtypes');
  }
  if (input.relation !== undefined || (input.resolve !== undefined &&
      kind !== 'links' && kind !== 'inlays' && kind !== 'completion')) return false;
  if (input.previous !== undefined && (kind !== 'semantic' || typeof input.previous !== 'string' ||
      !/^\d{1,16}$/.test(input.previous))) return false;
  if (kind === 'semantic') return true;
  if (kind === 'semanticRange') return !!range;
  if (kind === 'links' || (kind === 'completion' && input.resolve !== undefined)) return true;
  if (kind === 'inlays') return !!range || !!input.resolve;
  if (kind === 'colors') return input.color === undefined ? !range : !!range && validColor(input.color);
  if (kind === 'rename') return !!position && (input.newName === undefined ||
    (typeof input.newName === 'string' && !!input.newName.trim() && input.newName.length <= 4096 &&
      !/[\0\r\n]/.test(input.newName)));
  if (kind === 'selections') return Array.isArray(input.positions) && input.positions.length > 0 &&
    input.positions.length <= 256 && input.positions.every(validPosition);
  if (kind === 'symbols' || kind === 'folding') return true;
  if (triggerCharacter !== undefined && (typeof triggerCharacter !== 'string' || triggerCharacter.length > 32)) return false;
  if (options && (!Number.isInteger(options.tabSize) || options.tabSize < 1 || options.tabSize > 1024 ||
      typeof options.insertSpaces !== 'boolean')) return false;
  if (input.only !== undefined && (typeof input.only !== 'string' || input.only.length > 256)) return false;
  if (kind === 'actions') return !!range;
  if (kind === 'lenses') return true;
  if (kind === 'format') return !!options;
  if (kind === 'rangeFormat') return !!range && !!options;
  if (kind === 'typeFormat') return !!position && !!triggerCharacter && !!options;
  return !!position;
}

export function validOutput(kind: ProviderKind, output: ProviderOutput | null, legend?: TokenLegend) {
  if (!output || kind !== output.kind) return false;
  const validEdit = (item: unknown) => isTextEditPayload(item) && validSpan(item);
  switch (output.kind) {
    case 'semantic':
    case 'semanticRange': return validLegend(legend) && validSemanticResult(output.value, legend);
    case 'links':
      return Array.isArray(output.value) && output.value.length <= 2000 && output.value.every(item => item &&
        (item.tooltip === undefined || (typeof item.tooltip === 'string' && item.tooltip.length <= 1024)) &&
        (item.handle === undefined ? validTarget(item) :
          item.uri === '' && ticket(item.handle) && validSpan(item.range)));
    case 'linked':
      return Array.isArray(output.value) && output.value.length <= 256 && output.value.every(validSpan);
    case 'inlays':
      return Array.isArray(output.value) && output.value.length <= 2000 && output.value.every(validHint);
    case 'colors': return validColors(output.value);
    case 'rename': {
      const item = output.value;
      if (!item) return false;
      if (item.phase === 'location') return validSpan(item.range) && typeof item.placeholder === 'string'
        && item.placeholder.length <= 4096;
      if (item.phase === 'reject') return typeof item.message === 'string' && item.message.length <= 512;
      return item.phase === 'edit' && Number.isSafeInteger(item.handle) && item.handle > 0
        && Number.isSafeInteger(item.files) && item.files > 0 && item.files <= 256
        && Number.isSafeInteger(item.edits) && item.edits >= item.files;
    }
    case 'definition':
    case 'declaration':
    case 'typeDefinition':
    case 'implementation':
    case 'references':
      return Array.isArray(output.value) && output.value.length <= 2000 && output.value.every(validTarget);
    case 'paste': return validPasteChoices(output.value);
    case 'workspaceSymbols':
    case 'callHierarchy':
    case 'typeHierarchy': return validProjectSymbols(output.kind, output.value);
    case 'symbols': return validSymbols(output.value);
    case 'highlights':
      return Array.isArray(output.value) && output.value.length <= 2000 &&
        output.value.every(item => item && validSpan(item.range) && [0, 1, 2].includes(item.kind));
    case 'folding':
      return Array.isArray(output.value) && output.value.length <= 5000 && output.value.every(item => item &&
        Number.isSafeInteger(item.start) && Number.isSafeInteger(item.end) && item.start >= 0 && item.start < item.end);
    case 'selections':
      return Array.isArray(output.value) && output.value.length <= 256 && output.value.every(chain =>
        Array.isArray(chain) && chain.length <= 64 && chain.every(validSpan));
    case 'actions':
    case 'lenses':
      return Array.isArray(output.value) && output.value.length <= 256 &&
        output.value.every(item => item && Number.isSafeInteger(item.handle) && item.handle > 0 &&
          typeof item.title === 'string' && item.title.length <= 1024 &&
          (output.kind !== 'lenses' || ('range' in item && validSpan(item.range))));
    case 'format':
    case 'rangeFormat':
    case 'typeFormat': return Array.isArray(output.value) && output.value.every(validEdit);
    case 'hover': return Array.isArray(output.value?.contents) && output.value.contents.every(s => typeof s === 'string')
      && (!output.value.range || validSpan(output.value.range));
    case 'completion': return Array.isArray(output.value?.items) && output.value.items.length <= 2000 &&
      output.value.items.every(item => item && typeof item.label === 'string' && typeof item.text === 'string'
        && (item.handle === undefined || ticket(item.handle))
        && [item.labelDetail, item.description, item.documentation, item.detail, item.filterText, item.sortText]
          .every(value => value === undefined || typeof value === 'string')
        && [item.keepWhitespace, item.snippet, item.deprecated, item.preselect]
          .every(value => value === undefined || typeof value === 'boolean')
        && (!item.range || validSpan(item.range))
        && (!item.replaceRange || (!!item.range && validSpan(item.replaceRange)
          && item.range.startLine === item.range.endLine && item.range.startLine === item.replaceRange.startLine
          && item.range.startLine === item.replaceRange.endLine && item.range.startCharacter === item.replaceRange.startCharacter
          && item.range.endCharacter <= item.replaceRange.endCharacter))
        && (!item.additionalEdits || (Array.isArray(item.additionalEdits) && item.additionalEdits.every(validEdit))));
    case 'signature': return Array.isArray(output.value?.signatures) &&
      output.value.signatures.every(s => typeof s.label === 'string' && Array.isArray(s.parameters));
  }
}
