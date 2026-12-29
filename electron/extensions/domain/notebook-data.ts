import { validMime } from './notebooks';

export const bookLimits = {
  cells: 2000, text: 4 * 1024 * 1024, raw: 8 * 1024 * 1024, json: 14 * 1024 * 1024,
  outputs: 256, items: 64, totalItems: 2048, metadata: 512 * 1024, encoded: 6 * 1024 * 1024,
  documents: 16,
};
export type Metadata = Record<string, unknown>;
export type BookItem = { mime: string; base64: string };
export type BookOutput = { items: BookItem[]; metadata?: Metadata };
export type BookSummary = { success?: boolean; executionOrder?: number; timing?: { startTime: number; endTime: number } };
export type BookCell = {
  id: string; kind: 1 | 2; value: string; languageId: string; metadata?: Metadata;
  outputs?: BookOutput[]; executionSummary?: BookSummary;
};
export type BookData = { cells: BookCell[]; metadata?: Metadata };
export type Transient = {
  transientOutputs?: boolean;
  transientCellMetadata?: Record<string, boolean | undefined>;
  transientDocumentMetadata?: Record<string, boolean | undefined>;
};

function invalid(): never { throw new Error('Cuaderno dañado o demasiado grande.'); }

function readSummary(value: BookSummary) {
  const { executionOrder, success, timing } = value;
  const result: BookSummary = {};
  if (typeof success === 'boolean') result.success = success;
  if (Number.isSafeInteger(executionOrder) && executionOrder! >= 0) result.executionOrder = executionOrder;
  if (timing && Number.isFinite(timing.startTime) && Number.isFinite(timing.endTime) && timing.endTime >= timing.startTime)
    result.timing = { startTime: timing.startTime, endTime: timing.endTime };
  return result;
}

export function readBook(raw: BookData): BookData {
  if (!Array.isArray(raw?.cells) || raw.cells.length > bookLimits.cells) invalid();
  let text = 0, meta = 0, count = 0, encoded = 0;
  const seen = new Set<string>();
  function metadata(value?: Metadata) {
    if (value === undefined) return undefined;
    if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid();
    const serialized = JSON.stringify(value);
    if (!serialized || (meta += serialized.length) > bookLimits.metadata || !serialized.startsWith('{')) invalid();
    return JSON.parse(serialized) as Metadata;
  }
  const cells: BookCell[] = raw.cells.map(cell => {
    if (!cell || (cell.kind !== 1 && cell.kind !== 2) || typeof cell.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(cell.id) || seen.has(cell.id) ||
      typeof cell.value !== 'string' || (text += cell.value.length) > bookLimits.text ||
      typeof cell.languageId !== 'string' || !/^[\w.+#-]{1,96}$/.test(cell.languageId)) invalid();
    seen.add(cell.id);
    const list = cell.outputs ?? [];
    if (!Array.isArray(list) || list.length > bookLimits.outputs) invalid();
    const outputs: BookOutput[] = list.map(output => {
      if (!Array.isArray(output?.items) || output.items.length > bookLimits.items) invalid();
      const items: BookItem[] = output.items.map(item => {
        const data = item?.base64;
        if (!validMime(item?.mime) || typeof data !== 'string' || data.length % 4 !== 0 ||
          ++count > bookLimits.totalItems || (encoded += data.length) > bookLimits.encoded ||
          !/^[a-zA-Z0-9+/]*={0,2}$/.test(data)) invalid();
        return { mime: item.mime, base64: data };
      });
      return { items, metadata: metadata(output.metadata) };
    });
    return {
      id: cell.id, kind: cell.kind, value: cell.value, languageId: cell.languageId,
      metadata: metadata(cell.metadata) ?? {}, outputs,
      executionSummary: cell.executionSummary ? readSummary(cell.executionSummary) : undefined,
    };
  });
  return { cells, metadata: metadata(raw.metadata) ?? {} };
}

export function parseBook(text: unknown) {
  if (typeof text !== 'string' || !text || text.length > bookLimits.json) invalid();
  return readBook(JSON.parse(text));
}

export function encodeBook(data: BookData) {
  const value = JSON.stringify(readBook(data));
  if (value.length > bookLimits.json) invalid();
  return value;
}

export function persistentData(data: BookData, options: Transient) {
  function keep(meta?: Metadata, flags?: Transient['transientCellMetadata']) {
    if (!meta || !flags) return meta;
    return Object.fromEntries(Object.entries(meta).filter(([key]) => flags[key] !== true));
  }
  return {
    metadata: keep(data.metadata, options.transientDocumentMetadata),
    cells: data.cells.map(cell => ({
      ...cell, metadata: keep(cell.metadata, options.transientCellMetadata),
      ...(options.transientOutputs && { outputs: [], executionSummary: undefined }),
    })),
  };
}
