import type { BookCell } from './notebook-data';
import { viewTitle, viewType } from './webviews';

export type ControllerInfo = {
  id: string; type: string; label: string; description?: string; languages: string[]; order: boolean;
  preferred: number[];
};
export type Kernel = Omit<ControllerInfo, 'preferred'> & { owner: string; token: string; preferred: boolean };
export type CellChange = Pick<BookCell, 'id' | 'outputs' | 'executionSummary'>;
export type BookRun = { id: number; cells: number[]; running: number[]; kernel: string };
export type ExecutionRequest =
  | { action: 'controller'; kernel: string }
  | { action: 'run'; index?: number; kernel: string; content: string; editId?: string }
  | { action: 'interrupt' };
export type ExecutionEvent =
  | { action: 'controller'; id: string }
  | { action: 'run'; id: string; run: number; cells: number[] }
  | { action: 'interrupt'; run: number };
export type ExecutionUpdate =
  | { action: 'controllers'; entries: ControllerInfo[] }
  | { action: 'execution'; key: number; run: number; finished: boolean; running: number[];
      changes: CellChange[]; error?: string };

export function readController(raw: ControllerInfo): ControllerInfo | undefined {
  if (!viewType(raw?.id) || !viewType(raw.type) || !viewTitle(raw.label) ||
    !Array.isArray(raw.languages) || raw.languages.length > 128 ||
    !raw.languages.every(item => typeof item === 'string' && /^[\w.+#-]{1,96}$/.test(item))) return;
  const preferred = Array.isArray(raw.preferred) ? raw.preferred.slice(0, 16).filter(Number.isSafeInteger) : [];
  return { id: raw.id, type: raw.type, label: viewTitle(raw.label), description: viewTitle(raw.description) || undefined,
    languages: [...new Set(raw.languages)], order: raw.order === true, preferred };
}

export function supportsCode(kernel: Kernel, cell: Pick<BookCell, 'kind' | 'languageId'>) {
  return cell.kind === 2 && (!kernel.languages.length || kernel.languages.includes(cell.languageId));
}
