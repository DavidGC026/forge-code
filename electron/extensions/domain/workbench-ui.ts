/** No callbacks, extension objects or Electron dependencies may cross here. */
export type QuickButton = { title: string; icon: string };
export type QuickState = {
  stamp: number; revision: number; valueRevision: number; value: string;
  enabled: boolean; busy: boolean; ignoreFocusOut: boolean;
  step?: number; totalSteps?: number; buttons: QuickButton[];
  active?: number; selected?: number[]; keepScrollPosition?: boolean;
  validation?: { message: string; severity: number };
};
export type QuickChange =
  | { kind: 'value'; value: string }
  | { kind: 'button'; button: number; item?: number }
  | { kind: 'active'; index?: number }
  | { kind: 'selection' | 'accept'; indices: number[] };
export type Choice = {
  buttons?: QuickButton[];
  label: string;
  description?: string;
  detail?: string;
  picked?: boolean;
  separator?: boolean;
  alwaysShow?: boolean;
};
export type PickRequest = {
  quick?: QuickState; type: 'pick'; title?: string; placeholder?: string; items: Choice[];
  many: boolean; description: boolean; detail: boolean; trackFocus: boolean;
};
export type InputRequest = {
  quick?: QuickState; type: 'input'; title?: string; placeholder?: string; prompt?: string;
  value: string; password: boolean; selection?: [number, number]; validate: boolean;
};
export type ClipboardRequest = { type: 'permission'; operation: 'read' | 'write' };
export type UiQuestion = PickRequest | InputRequest | ClipboardRequest;
export type UiResource = { key: number; owner: string };
export type UiPrompt = UiResource & { question: UiQuestion };
export type UiChannel = UiResource & { name: string; text: string; clipped: boolean };
export type UiProgress = UiResource & {
  title: string; message: string; percent?: number; cancellable: boolean; cancelling: boolean;
};
export type StatusContent = {
  language?: { severity: number; busy: boolean };
  itemId: string; priority: number; right: boolean; label: string; tooltip?: string; title?: string;
  accessibility?: string; color?: string; background?: string; actionable: boolean; stamp: number;
};
export type UiStatus = UiResource & StatusContent;
export interface UiState {
  version: 1;
  revision: number;
  channels: UiChannel[];
  status: UiStatus[];
  context?: import('./extension-context-keys').ContextItems;
  prompts: UiPrompt[];
  progress: UiProgress[];
  reveal?: { key: number; show: boolean; preserveFocus: boolean; revision: number };
}
export type UiAction =
  | { key: number; action: 'quick'; stamp: number; change: QuickChange }
  | { key: number; action: 'run'; stamp: number }
  | { key: number; action: 'cancel' | 'clear' | 'allow' }
  | { key: number; action: 'pick'; indices: number[] }
  | { key: number; action: 'focus'; index: number }
  | { key: number; action: 'validate' | 'input'; value: string };
export type UiReply = { ok: boolean; message?: string; severity?: number };
export type ExtensionUiApi = {
  snapshot: () => Promise<UiState>;
  onChange: (fn: (state: UiState) => void) => { dispose: () => void };
  act: (action: UiAction) => Promise<UiReply>;
};

export type UiOperation =
  | { op: 'status'; id: number; item: StatusContent }
  | { op: 'output.create'; id: number; name: string }
  | { op: 'output.write'; id: number; text: string; replace: boolean; clipped: boolean }
  | { op: 'output.show'; id: number; show: boolean; preserveFocus: boolean }
  | { op: 'progress.start'; id: number; title: string; cancellable: boolean }
  | { op: 'progress.report'; id: number; message?: string; increment?: number }
  | { op: 'quick.update'; id: number; question: PickRequest | InputRequest }
  | { op: 'question'; id: number; question: PickRequest | InputRequest }
  | { op: 'clipboard'; id: number; operation: 'read' | 'write'; text?: string }
  | { op: 'dispose'; id: number }
  | { op: 'context'; key: string; value: import('./extension-context-keys').ContextValue | null }
  | { op: 'reset' };

export type UiHostEvent =
  | { id: number; event: 'quick'; stamp: number; change: QuickChange }
  | { id: number; event: 'run'; stamp: number }
  | { id: number; event: 'cancel' }
  | { id: number; event: 'focus'; index: number }
  | { id: number; event: 'validate'; value: string };

export const UI_TIMEOUT = 180_000;
export const UI_TEXT_LIMIT = 128 * 1024;
export const UI_INPUT_LIMIT = 16 * 1024;
export const UI_PICK_LIMIT = 2500;
