import type { OutputProvider, OutputView, OutputRequest, OutputLayout, OutputEvent, OutputMessage } from './notebook-renderers';
import type { Kernel, BookRun, ExecutionRequest, ExecutionUpdate, ExecutionEvent } from './notebook-execution';
import type { EditorChoice } from './custom-editors';
import type { WebSignal } from './webviews';

export type BookChoice = EditorChoice & { notebook: true };
export type BookModel = {
  key: number; owner: string; file: string; type: string; label: string;
  renderers: OutputProvider[]; view?: OutputView;
  controllers: Kernel[]; controller?: string; run?: BookRun; notice?: string;
  content: string; saved: string; dirty: boolean; online: boolean;
  revision: number; reveal: number; selected: number; transientOutputs: boolean; editId?: string;
};
export type NotebookSnapshot = { revision: number; books: BookModel[] };
export type BookOpen = { owner: string; type: string; file: string; preserve?: boolean };
export type BookRequest = { key: number } & (
  | OutputRequest
  | ExecutionRequest
  | { action: 'edit'; content: string; editId?: string }
  | { action: 'save'; content: string; overwrite?: number }
  | { action: 'reload'; conflict: number }
  | { action: 'show' | 'hide' | 'close' }
  | { action: 'select'; index: number }
);
export type BookResult =
  | { ok: true; key: number; content?: string }
  | { ok: false; error: string; conflict?: number; missing?: boolean };
export type NotebookApi = {
  snapshot(): Promise<NotebookSnapshot>;
  onChange(callback: (snapshot: NotebookSnapshot) => void): { dispose(): void };
  choices(file: string): Promise<BookChoice[]>;
  layout(query: OutputLayout): Promise<boolean>;
  onShortcut(callback: (key: number, action: WebSignal) => void): { dispose(): void };
  open(query: BookOpen): Promise<BookResult>;
  request(query: BookRequest): Promise<BookResult>;
};
export type BookEvent = { key: number } & (
  | OutputEvent
  | ExecutionEvent
  | { action: 'load'; type: string; file: string; bytes?: Uint8Array; content?: string; dirty?: boolean }
  | { action: 'sync'; content: string; dirty: boolean }
  | { action: 'select'; selected: number; visible: boolean }
  | { action: 'serialize' | 'saved' | 'close' }
);
export type BookUpdate =
  | OutputMessage
  | ExecutionUpdate
  | { action: 'open'; file: string }
  | { action: 'save'; key: number; content: string }
  | { action: 'show'; key: number; preserve: boolean }
  | { action: 'select'; key: number; index: number };
