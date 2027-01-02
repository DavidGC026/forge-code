// Presentation metadata only. Never copy WebPanel state, notebook cells,
// resource grants or the actual sides of a Git diff into a tab event.
export type PanelTab = { label: string; dirty: boolean } & (
  | { kind: 'webview'; type: string }
  | { kind: 'custom' | 'notebook'; type: string; file: string }
  | { kind: 'diff'; file: string; base: string; modified?: string }
);

/** `vscode.ViewColumn` from an extension. Anything else means "no preference". */
export const viewColumn = (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value) && value >= -2 && value !== 0 && value <= 9 ? value : undefined;

export function validPanel(value: unknown): value is PanelTab {
  const tab = value as PanelTab;
  const text = (v: unknown, limit: number) => typeof v === 'string' && !!v && v.length <= limit && !/[\0\r\n]/.test(v);
  if (!tab || !text(tab.label, 1024) || typeof tab.dirty !== 'boolean') return false;
  if (tab.kind !== 'webview' && !text(tab.file, 8192)) return false;
  if (tab.kind === 'diff') return text(tab.base, 256) && (tab.modified === undefined || text(tab.modified, 256));
  return (tab.kind === 'custom' || tab.kind === 'notebook' || tab.kind === 'webview') && text(tab.type, 256);
}
