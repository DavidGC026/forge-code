import { MAX_SEMANTIC_ITEMS, validLegend, validSemanticData } from '../../extensions/domain/semantic-tokens';
import type { Range } from './primitives';

export class SemanticTokensLegend {
  constructor(readonly tokenTypes: string[], readonly tokenModifiers: string[] = []) {}
}

export class SemanticTokens {
  constructor(readonly data: Uint32Array, readonly resultId?: string) {}
}

export class SemanticTokensEdit {
  constructor(readonly start: number, readonly deleteCount: number, readonly data?: Uint32Array) {}
}

export class SemanticTokensEdits {
  constructor(readonly edits: SemanticTokensEdit[], readonly resultId?: string) {}
}

type Row = [line: number, start: number, length: number, type: number, modifiers: number];

export class SemanticTokensBuilder {
  private readonly rows: Row[] = [];
  constructor(private readonly legend?: SemanticTokensLegend) {
    if (legend && !validLegend(legend)) throw new TypeError('Leyenda semántica inválida.');
  }

  push(line: number, char: number, length: number, tokenType: number, tokenModifiers?: number): void;
  push(range: Range, tokenType: string, tokenModifiers?: readonly string[]): void;
  push(first: number | Range, second: number | string, third?: number | readonly string[], type?: number, mods = 0) {
    if (this.rows.length >= MAX_SEMANTIC_ITEMS) throw new RangeError('Demasiados tokens semánticos.');
    let row: Row;
    if (typeof first === 'number') {
      row = [first, second as number, third as number, type!, mods];
    } else {
      if (!this.legend || typeof second !== 'string' || first.start.line !== first.end.line) {
        throw new TypeError('Se requiere una leyenda y un rango de una línea.');
      }
      const index = this.legend.tokenTypes.indexOf(second);
      if (index < 0) throw new RangeError('Tipo de token desconocido.');
      let mask = 0;
      for (const name of (third ?? []) as readonly string[]) {
        const bit = this.legend.tokenModifiers.indexOf(name);
        if (bit < 0) throw new RangeError('Modificador desconocido.');
        mask = (mask | (1 << bit)) >>> 0;
      }
      row = [first.start.line, first.start.character, first.end.character - first.start.character, index, mask];
    }
    if (!validSemanticData(row, this.legend)) throw new RangeError('Token semántico inválido.');
    this.rows.push(row);
  }

  build(resultId?: string) {
    const sorted = this.rows.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const data = new Uint32Array(sorted.length * 5);
    let line = 0, start = 0, i = 0;
    for (const [y, x, length, type, mods] of sorted) {
      data[i++] = y - line;
      data[i++] = y === line ? x - start : x;
      data[i++] = length;
      data[i++] = type;
      data[i++] = mods;
      line = y;
      start = x;
    }
    if (!validSemanticData(data, this.legend)) throw new RangeError('Los tokens semánticos se solapan.');
    return new SemanticTokens(data, resultId);
  }
}
