export const SCM_LIMITS = { sources: 32, groups: 64, files: 2000, buttons: 16, input: 8192, bytes: 2 * 1024 * 1024 };
export type ScmFile = {
  label: string; directory: string; context?: string; tooltip?: string; icon?: string;
  faded: boolean; strike: boolean; command: boolean;
};
export type ScmGroup = { id: string; label: string; files: ScmFile[] };
export type ScmInput = { value: string; placeholder: string; enabled: boolean; visible: boolean; stamp: number };
export type ScmData = {
  id: string; label: string; root?: string; revision: number; groups: ScmGroup[]; limited: boolean;
  count?: number; input: ScmInput; accept?: string; buttons: string[]; diff: boolean;
};
export type ScmSource = ScmData & { key: number; owner: string };
export type ScmSnapshot = { revision: number; sources: ScmSource[]; trusted: boolean };
export type ScmUpdate = { provider: number; data?: ScmData };
export type ScmAction =
  | { action: 'edit'; value: string; stamp: number }
  | { action: 'accept'; value: string; stamp: number }
  | { action: 'button'; index: number }
  | { action: 'menu'; command: string; group?: number; file?: number }
  | { action: 'open' | 'compare'; group: number; file: number };
export type ScmRequest = ScmAction & { key: number; revision: number };
export type HostScmRequest = ScmAction & { provider: number; revision: number };
export type ScmResult = null | { ok: true; path?: string; original?: string; modified?: string };
export type ScmApi = {
  snapshot(): Promise<ScmSnapshot>;
  onChange(cb: (snapshot: ScmSnapshot) => void): { dispose(): void };
  request(query: ScmRequest): Promise<ScmResult>;
};
export const cut = (value: unknown, n = 256) => typeof value === 'string' ? value.slice(0, n) : '';
export const scmIndex = (value: unknown, length: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < length;

export function readScm(raw: ScmData): ScmData | null {
  if (!cut(raw?.id) || !cut(raw.label) || !Number.isSafeInteger(raw.revision) || raw.revision <= 0 ||
      !Number.isSafeInteger(raw.input?.stamp) || raw.input.stamp <= 0 ||
      !Array.isArray(raw.buttons) || raw.buttons.length > SCM_LIMITS.buttons ||
      !Array.isArray(raw.groups) || raw.groups.length > SCM_LIMITS.groups) return null;
  const groups: ScmGroup[] = [];
  let total = 0;
  for (const group of raw.groups) {
    if (!cut(group?.id) || !cut(group.label) || !Array.isArray(group.files)) return null;
    total += group.files.length;
    if (total > SCM_LIMITS.files) return null;
    const files: ScmFile[] = [];
    for (const file of group.files) {
      if (!cut(file?.label)) return null;
      files.push({
        label: cut(file.label), directory: cut(file.directory, 512), context: cut(file.context),
        tooltip: cut(file.tooltip, 512), icon: cut(file.icon, 96), command: file.command === true,
        faded: file.faded === true, strike: file.strike === true,
      });
    }
    groups.push({ id: cut(group.id), label: cut(group.label), files });
  }
  const { input } = raw;
  return {
    id: cut(raw.id), label: cut(raw.label), root: cut(raw.root), revision: raw.revision, groups,
    limited: raw.limited === true, diff: raw.diff === true, buttons: raw.buttons.map(title => cut(title)),
    count: Number.isSafeInteger(raw.count) && raw.count! >= 0 ? raw.count : undefined,
    accept: cut(raw.accept) || undefined,
    input: { value: cut(input.value, SCM_LIMITS.input), placeholder: cut(input.placeholder),
      enabled: input.enabled === true, visible: input.visible === true, stamp: input.stamp },
  };
}
