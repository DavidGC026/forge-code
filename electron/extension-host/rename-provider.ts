import type { HostProviderQuery, ProviderOutput } from '../extensions/domain/providers';
import { Position, Range, type CancellationToken } from './vscode-api/primitives';
import { span } from './vscode-api/spans';
import type { TextDocument } from './vscode-api/text-document';
import { WorkspaceEdit } from './vscode-api/workspace-edit';

const reject = (message: string): ProviderOutput =>
  ({ kind: 'rename', value: { phase: 'reject', message: message.slice(0, 512) } });

export async function renameRequest(provider: Record<string, unknown>, query: HostProviderQuery,
  doc: TextDocument, token: CancellationToken, remember: (edit: WorkspaceEdit) => { handle: number; files: number; edits: number } | undefined,
): Promise<ProviderOutput | null> {
  const { position, newName } = query.input;
  if (!position) return null;
  const at = new Position(position.line, position.character);
  const stale = () => token.isCancellationRequested || doc.isClosed || doc.version !== query.version;
  try {
    if (newName === undefined) {
      const result = typeof provider.prepareRename === 'function'
        ? await provider.prepareRename(doc, at, token) : doc.getWordRangeAtPosition(at);
      if (stale()) return null;
      const raw = result?.range ?? result;
      if (!span(raw)) return reject('Elige un símbolo que se pueda renombrar.');
      const range = new Range(raw.start, raw.end);
      if (!range.contains(at) || !doc.validateRange(range).isEqual(range)) {
        return reject('El rango indicado por la extensión no incluye el cursor.');
      }
      const text = result?.placeholder ?? doc.getText(range);
      if (typeof text !== 'string' || text.length > 4096 || /[\0\r\n]/.test(text)) {
        return reject('El nombre debe caber en una línea.');
      }
      return { kind: 'rename', value: { phase: 'location', range: span(range)!, placeholder: text } };
    }
    if (typeof provider.provideRenameEdits !== 'function') return null;
    const edits = await provider.provideRenameEdits(doc, at, newName, token);
    if (stale() || !(edits instanceof WorkspaceEdit)) return null;
    const proposal = remember(edits);
    return proposal ? { kind: 'rename', value: { phase: 'edit', ...proposal } }
      : reject('No hay cambios aplicables o se excedió el límite de edición.');
  } catch (error) {
    if (stale()) return null;
    const message = typeof error === 'string' ? error : error instanceof Error ? error.message : undefined;
    return reject(message || 'La extensión rechazó el cambio de nombre.');
  }
}
