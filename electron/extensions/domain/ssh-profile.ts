import { catalogVersion, extensionId } from './catalog';

export type SshPackage = { id: string; version: string };
export type SshPreferences = { 'editor.tabSize'?: number; 'editor.insertSpaces'?: boolean; 'files.eol'?: '\n' | '\r\n' | 'auto' };
export type SshSelection = { packages: SshPackage[]; settings: SshPreferences };
export type SshProfile = {
  workspace: string;
  revision: number;
  choices: SshPackage[];
  current: SshSelection;
  saved?: SshSelection;
};
export type SshProfileAction =
  | { action: 'get' | 'forget'; workspace: string }
  | { action: 'save' | 'apply'; workspace: string; revision: number; selection: SshSelection };
export type SshProfileApi = (request: SshProfileAction) => Promise<SshProfile & { cancelled?: boolean }>;
export type SshPlan = { packages: (SshPackage & { files: number; bytes: number })[]; settings: SshPreferences };
export const profilePackageLimit = 16;

export function allowedPreferences(raw: unknown): SshPreferences {
  const input = raw as SshPreferences;
  const values: SshPreferences = {};
  const spaces = input?.['editor.insertSpaces'];
  if (typeof spaces === 'boolean') values['editor.insertSpaces'] = spaces;
  const size = input?.['editor.tabSize'];
  if (typeof size === 'number' && Number.isInteger(size) && size > 0 && size <= 32) values['editor.tabSize'] = size;
  const eol = input?.['files.eol'];
  if (eol === '\r\n' || eol === '\n' || eol === 'auto') values['files.eol'] = eol;
  return values;
}

/** Stored profiles describe a proposed set of versions. They carry neither
 * permissions nor paths to installed packages and never authorize execution. */
export function selection(raw: unknown): SshSelection {
  const data = raw as SshSelection;
  if (!data || !Array.isArray(data.packages) || !data.settings || Array.isArray(data.settings) ||
      typeof data.settings !== 'object') throw new Error('Selección SSH inválida.');
  if (data.packages.length > profilePackageLimit)
    throw new Error('Puedes aplicar hasta ' + profilePackageLimit + ' extensiones juntas.');
  const settings = allowedPreferences(data.settings);
  if (Object.keys(settings).length !== Object.keys(data.settings).length)
    throw new Error('El perfil solo admite preferencias básicas de edición.');
  const ids = new Set<string>();
  const packages = Array.from(data.packages, value => {
    const id = extensionId(value?.id);
    if (!id || id !== value.id || ids.has(id) || !catalogVersion(value.version))
      throw new Error('Se requiere una lista de extensiones SSH con versiones exactas y sin duplicados.');
    ids.add(id);
    return { id, version: value.version };
  });
  return { packages, settings };
}
