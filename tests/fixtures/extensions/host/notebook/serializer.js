'use strict';
// A non-text signature makes accidental saves of the UI representation visible.
const signature = Buffer.from([0xff, 0x00, 0x46, 0x4f]);
const bytes = data => Buffer.concat([signature, Buffer.from(JSON.stringify(data))]);
function decode(data) {
  const buffer = Buffer.from(data);
  if (!buffer.subarray(0, signature.length).equals(signature)) throw new Error('Firma de Folio no válida.');
  return JSON.parse(buffer.subarray(signature.length).toString('utf8'));
}
function serializer(api) {
  return {
    deserializeNotebook(input) {
      const raw = decode(input);
      const data = new api.NotebookData(raw.cells.map(cell => {
        const result = new api.NotebookCellData(cell.kind, cell.value, cell.languageId);
        result.metadata = cell.metadata;
        result.executionSummary = cell.executionSummary;
        result.outputs = (cell.outputs ?? []).map(output => new api.NotebookCellOutput(
          output.items.map(item => new api.NotebookCellOutputItem(Buffer.from(item.base64, 'base64'), item.mime)),
          output.metadata));
        return result;
      }));
      data.metadata = raw.metadata;
      return data;
    },
    serializeNotebook(data) {
      return bytes({ ...data, cells: data.cells.map(cell => ({
        ...cell, outputs: (cell.outputs ?? []).map(output => ({
          ...output, items: output.items.map(item => ({ mime: item.mime, base64: Buffer.from(item.data).toString('base64') })),
        })),
      })) });
    },
  };
}
function sample(text = '6 + 4') {
  return bytes({ metadata: { title: 'Ensayo' }, cells: [
    { kind: 1, languageId: 'markdown', value: '# Resultados' },
    { kind: 2, languageId: 'javascript', value: text, metadata: { line: 4 } },
  ] });
}
module.exports = { serializer, sample, bytes, decode };
