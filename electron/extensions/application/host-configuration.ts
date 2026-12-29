import { validLanguageId, type LanguageBlock } from '../domain/language-settings';
import { RpcError } from '../domain/rpc-protocol';
import type { ConfigurationInspection, ConfigurationService } from './configuration-service';

interface SettingScopes {
  defaultValue?: unknown; globalValue?: unknown; workspaceValue?: unknown;
  languageBlocks?: LanguageBlock[];
}

/** Keep the origin of a value. Extensions use inspect() to tell an explicit
 * user choice from a default supplied by the manifest. */
export function hostSettings(entries: ConfigurationInspection[], restricted: ReadonlySet<string>) {
  const configuration: Record<string, unknown> = Object.create(null);
  const scopes: Record<string, SettingScopes> = Object.create(null);
  for (const entry of entries) {
    const { key, userValue, overrideValue, defaultValue } = entry;
    if (!allowedKey(key)) continue;
    const fallback = overrideValue === undefined ? defaultValue : overrideValue;
    const local = restricted.has(key) ? undefined : entry.workspaceValue;
    configuration[key] = local !== undefined ? local : userValue !== undefined ? userValue : fallback;
    scopes[key] = { defaultValue: fallback, globalValue: userValue, workspaceValue: local };
    if (entry.languageOverridable) scopes[key].languageBlocks = (entry.languageBlocks ?? []).flatMap(block => {
      if (!restricted.has(key)) return [block];
      const { workspaceLanguageValue: _, ...safe } = block;
      return safe.defaultLanguageValue !== undefined || safe.globalLanguageValue !== undefined ? [safe] : [];
    });
  }
  return { configuration, scopes };
}

function allowedKey(key: string) {
  return typeof key === 'string' && key.length <= 512 && !key.startsWith('[') && key.split('.').every(part =>
    part && !['__proto__', 'prototype', 'constructor'].includes(part));
}

export function writeHostSetting(service: Pick<ConfigurationService, 'inspectAll' | 'setValue'>,
  trusted: boolean, owner: string, payload: unknown) {
  const body = payload as { key: string; clear: boolean; value?: unknown; scope: string; languageId?: string };
  if (!owner || !trusted) throw new RpcError('CANCELLED', 'Cambiar preferencias requiere una carpeta de confianza.');
  if (!body || !allowedKey(body.key) || (body.scope !== 'user' && body.scope !== 'workspace')
      || typeof body.clear !== 'boolean' || (!body.clear && body.value === undefined)) {
    throw new RpcError('INVALID_PAYLOAD', 'Preferencia o ámbito inválido.');
  }
  const setting = service.inspectAll().find(entry => entry.key === body.key);
  if (!setting || setting.ownerId !== owner) {
    throw new RpcError('CANCELLED', 'Cada extensión solo puede modificar sus propias preferencias.');
  }
  if (body.languageId !== undefined && (!validLanguageId(body.languageId) || !setting.languageOverridable))
    throw new RpcError('INVALID_PAYLOAD', 'La preferencia no admite ese lenguaje.');
  let value;
  if (!body.clear) {
    try {
      const json = JSON.stringify(body.value);
      if (json.length > 128 * 1024) throw new Error();
      value = JSON.parse(json);
    } catch {
      throw new RpcError('INVALID_PAYLOAD', 'La preferencia debe ser JSON de hasta 128 Ki caracteres.');
    }
  }
  if (body.languageId) service.setValue(body.key, value, body.scope, body.languageId);
  else service.setValue(body.key, value, body.scope);
  return { ok: true };
}
