import { useEffect, useMemo, useState } from 'react';
import { resolveLanguage, validLanguageId } from '../../electron/extensions/domain/language-settings';
import { useStore } from '../store';
import { RotateCcw } from 'lucide-react';
import type { ExtensionConfigurationValue } from '../types';

function formatValue(value: unknown): string {
  if (value === undefined) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function parseInputValue(
  raw: string,
  setting: ExtensionConfigurationValue,
): unknown {
  switch (setting.type) {
    case 'number':
    case 'integer': {
      const parsed = Number(raw);
      return Number.isNaN(parsed) ? raw : parsed;
    }
    case 'array':
    case 'object':
      try {
        return JSON.parse(raw);
      } catch {
        return raw; // let the main-process validation produce the error
      }
    default:
      return raw;
  }
}

/** One editable row: control shape follows the declared schema. Edits land
 *  in the scope currently providing the effective value (workspace when the
 *  workspace already overrides, user otherwise). */
type Scope = 'user' | 'workspace';
function SettingRow({ original, language, scope }: { original: ExtensionConfigurationValue; language: string; scope: Scope }) {
  const exact = original.languageBlocks?.find(block => block.ids.length === 1 && block.ids[0] === language);
  const custom = scope === 'user' ? exact?.globalLanguageValue : exact?.workspaceLanguageValue;
  const setting = useMemo(() => {
    if (!language) return original;
    const layers = original.languageBlocks ?? [];
    const visible = scope === 'workspace' ? layers : layers.map(({ workspaceLanguageValue: _, ...rest }) => rest);
    const base = scope === 'workspace' || original.workspaceValue === undefined ? original.effectiveValue :
      [original.userValue, original.overrideValue, original.defaultValue].find(value => value !== undefined);
    const value = resolveLanguage(visible, language, base).value;
    return { ...original, effectiveValue: value };
  }, [language, original, scope]);
  const setExtensionSetting = useStore((s) => s.setExtensionSetting);
  const [draft, setDraft] = useState(() => formatValue(setting.effectiveValue));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(formatValue(setting.effectiveValue));
  }, [setting.effectiveValue]);

  const editScope = language ? scope : setting.effectiveSource === 'workspace' ? 'workspace' : 'user';
  const canReset = language ? custom !== undefined : setting.effectiveSource === 'user' || setting.effectiveSource === 'workspace';
  const submit = async (value: unknown) => {
    setError(await setExtensionSetting(setting.key, value, editScope, language || undefined));
  };

  return (
    <div className="py-2 border-b border-forge-border/30 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <code className="text-[12px] text-forge-text-strong break-all">{setting.key}</code>
        <div className="flex items-center gap-1.5 flex-shrink-0">
          {canReset && (
            <button
              title={editScope === 'workspace' ? 'Borrar valor de la carpeta' : 'Restablecer valor'}
              onClick={() => void submit(undefined)}
              className="w-5 h-5 flex items-center justify-center rounded text-forge-text-dim hover:text-forge-text hover:bg-forge-wash/10"
            >
              <RotateCcw size={11} />
            </button>
          )}
          {setting.type === 'boolean' ? (
            <input aria-label={setting.key}
              type="checkbox"
              checked={setting.effectiveValue === true}
              onChange={(e) => void submit(e.target.checked)}
              className="accent-forge-accent"
            />
          ) : setting.enum ? (
            <select aria-label={setting.key}
              value={formatValue(setting.effectiveValue)}
              onChange={(e) => {
                const chosen = setting.enum!.find(
                  (option) => formatValue(option) === e.target.value,
                );
                void submit(chosen);
              }}
              className="bg-forge-input text-forge-text text-[11px] rounded px-1.5 py-1 outline-none border border-forge-border/50 focus:border-forge-accent/60 max-w-[160px]"
            >
              {setting.enum.map((option) => (
                <option key={formatValue(option)} value={formatValue(option)}>
                  {formatValue(option)}
                </option>
              ))}
            </select>
          ) : (
            <input aria-label={setting.key}
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => {
                if (draft !== formatValue(setting.effectiveValue)) {
                  void submit(parseInputValue(draft, setting));
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
              className="bg-forge-input text-forge-text text-[11px] rounded px-1.5 py-1 outline-none border border-forge-border/50 focus:border-forge-accent/60 w-[160px]"
            />
          )}
        </div>
      </div>
      {setting.description && (
        <p className="mt-0.5 text-[11px] leading-snug text-forge-text-dim">
          {setting.description}
        </p>
      )}
      <div className="mt-0.5 text-[10px] text-forge-text-dim">
        {language ? (canReset ? 'Valor para ' + language : 'Heredado para ' + language) :
          setting.effectiveSource === 'workspace'
          ? 'Definido en .forge/settings.json'
          : setting.effectiveSource === 'user'
            ? 'Modificado por ti'
            : setting.effectiveSource === 'extension-override'
              ? 'Valor definido por otra extensión'
              : 'Valor predeterminado'}
      </div>
      {error && <p className="mt-1 text-[11px] text-forge-danger/90">{error}</p>}
    </div>
  );
}

/** Settings declared by one installed extension, editable in place. */
export default function ExtensionSettingsSection({ extensionId }: { extensionId: string }) {
  const [language, selectLanguage] = useState('');
  const [scope, selectScope] = useState<Scope>('user');
  const openTabs = useStore(s => s.openTabs);
  const installed = useStore(s => s.installedExtensions);
  const local = useStore(s => !!s.workspacePath && !s.workspacePath.startsWith('ssh://'));
  const extensionConfiguration = useStore((s) => s.extensionConfiguration);
  const refreshExtensionConfiguration = useStore((s) => s.refreshExtensionConfiguration);

  useEffect(() => {
    void refreshExtensionConfiguration();
  }, [refreshExtensionConfiguration]);

  const owned = extensionConfiguration.filter(
    (setting) => setting.ownerId === extensionId.toLowerCase(),
  );
  if (owned.length === 0) return null;
  const supported = owned.filter(entry => entry.languageOverridable);
  const visible = language ? supported : owned;
  const languages = new Set([
    ...openTabs.map(tab => tab.language),
    ...supported.flatMap(entry => entry.languageBlocks?.flatMap(block => block.ids) ?? []),
    ...installed.flatMap(extension => extension.languages.map(item => item.id)),
    ...((window as Window & { monaco?: typeof import('monaco-editor') }).monaco?.languages.getLanguages().map(l => l.id) ?? []),
    'javascript', 'typescript', 'plaintext', 'python', 'java', 'json', 'html', 'css', 'markdown', language,
  ].filter(validLanguageId));
  const field = 'rounded border border-forge-border bg-forge-input px-2 py-1 text-[12px] text-forge-text';

  return (
    <div className="mb-5">
      <div className="text-[11px] font-semibold uppercase tracking-[0.13em] text-forge-gold mb-1">
        Configuración ({visible.length})
      </div>
      {!!supported.length && <div className="flex flex-wrap items-center gap-2 mt-2 mb-3">
        <label className="text-[11px] text-forge-text-dim" htmlFor="extension-setting-language">Lenguaje</label>
        <select id="extension-setting-language" className={field} value={language} onChange={e => selectLanguage(e.target.value)}>
          <option value="">General</option>
          {[...languages].sort().map(id => <option key={id}>{id}</option>)}
        </select>
        {language && <select aria-label="Guardar ajustes de lenguaje en" className={field}
          value={local ? scope : 'user'} onChange={e => selectScope(e.target.value as Scope)}>
          <option value="user">Perfil de usuario</option>
          {local && <option value="workspace">Esta carpeta</option>}
        </select>}
      </div>}
      {visible.map((setting) => (
        <SettingRow key={[setting.key, language, scope].join('/')} original={setting} language={language}
          scope={local ? scope : 'user'} />
      ))}
    </div>
  );
}
