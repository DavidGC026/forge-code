import { NotebookCellData, NotebookCellOutput, NotebookCellOutputItem, NotebookData } from './vscode-api/notebook-types';
import { bookLimits, readBook, type BookData, type BookOutput } from '../extensions/domain/notebook-data';

export function toOutputs(outputs?: BookOutput[]) {
  return (outputs ?? []).map(output => new NotebookCellOutput(output.items.map(item =>
    new NotebookCellOutputItem(new Uint8Array(Buffer.from(item.base64, 'base64')), item.mime)), output.metadata));
}

export function toNotebook(data: BookData) {
  const book = new NotebookData(data.cells.map(entry => {
    const cell = new NotebookCellData(entry.kind, entry.value, entry.languageId);
    cell.metadata = entry.metadata;
    cell.executionSummary = entry.executionSummary;
    cell.outputs = toOutputs(entry.outputs);
    return cell;
  }));
  book.metadata = data.metadata;
  return book;
}

export function fromNotebook(data: NotebookData, ids?: string[]): BookData {
  if (!Array.isArray(data?.cells) || data.cells.length > bookLimits.cells) throw new Error('Lista de celdas no válida.');
  let bytes = 0, count = 0;
  return readBook({
    metadata: data.metadata,
    cells: data.cells.map((cell, index) => {
      if (!cell || (cell.kind !== 1 && cell.kind !== 2) ||
        (cell.outputs && (!Array.isArray(cell.outputs) || cell.outputs.length > bookLimits.outputs)))
        throw new Error('Celda no válida.');
      const outputs = cell.outputs?.map(output => {
        if (!Array.isArray(output.items) || output.items.length > bookLimits.items) throw new Error('Salida no válida.');
        const items = output.items.map(item => {
          if (!(item.data instanceof Uint8Array) || ++count > bookLimits.totalItems ||
            (bytes += item.data.byteLength) > bookLimits.encoded) throw new Error('Resultado de celda demasiado grande.');
          return { mime: item.mime, base64: Buffer.from(item.data).toString('base64') };
        });
        return { items, metadata: output.metadata };
      });
      return { id: ids?.[index] ?? 'c' + index, kind: cell.kind, languageId: cell.languageId,
        value: cell.value, metadata: cell.metadata, outputs, executionSummary: cell.executionSummary };
    }),
  });
}
