import { RpcError } from '../../extensions/domain/rpc-protocol';
import { EventEmitter, type Event } from './primitives';

type Values = Record<string, unknown>;
interface Change { affectsConfiguration(section: string, scope?: unknown): boolean }
export interface SettingsSource {
  configuration?: () => Values;
  scopes?: () => Values;
  trusted?: boolean;
  request?: (method: string, payload: unknown, owner: string) => Promise<unknown>;
  reportUnsupportedApi(api: string, owner: string): void;
}

const safe = (key: string) => !['__proto__', 'prototype', 'constructor'].includes(key);
const owns = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);
const nested = (x: unknown): x is Values => !!x && typeof x === 'object' && !Array.isArray(x);

function tree(values: Values) {
  const root: Values = {};
  for (const [key, val] of Object.entries(values)) {
    const parts = key.split('.');
    if (parts.some(k => !k || !safe(k)) || val === undefined) continue;
    let node = root;
    for (const part of parts.slice(0, -1)) {
      if (!owns(node, part) || !nested(node[part])) node[part] = {};
      node = node[part] as Values;
    }
    node[parts[parts.length - 1]] = structuredClone(val);
  }
  return root;
}

function read(root: unknown, section: string): unknown {
  let node = root;
  if (!section) return node;
  for (const part of section.split('.')) {
    if (!safe(part) || !nested(node) || !owns(node, part)) return undefined;
    node = node[part];
  }
  return node;
}

export function changedSettings(before: Values, after: Values): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key =>
    JSON.stringify(before[key]) !== JSON.stringify(after[key]));
}

export class HostConfiguration {
  private changes = new EventEmitter<Change>();
  readonly onDidChangeConfiguration: Event<Change> = (...args) => this.changes.event(...args);
  resume() { this.changes = new EventEmitter<Change>(); }
  constructor(private readonly source: SettingsSource, private readonly owner: string) {}

  changed(keys: readonly string[]) {
    if (!keys.length) return;
    this.changes.fire(Object.freeze({
      affectsConfiguration: (section: string) => typeof section === 'string' && keys.some(key =>
        !section || key === section || key.startsWith(section + '.') || section.startsWith(key + '.')),
    }));
  }

  getConfiguration = (section = '') => {
    const config = tree(this.source.configuration?.() ?? {});
    const scopes = this.source.scopes?.() ?? {};
    const branch = read(config, section);
    const fullKey = (key: string) => [section, key].filter(Boolean).join('.');
    const properties: Values = nested(branch) ? structuredClone(branch) : {};
    // Methods must not be spread into client settings sent to language servers.
    return Object.defineProperties(properties, {
      get: { value: (key: string, fallback?: unknown) => {
        const value = read(branch, key);
        return value === undefined ? fallback : structuredClone(value);
      } },
      has: { value: (key: string) => read(branch, key) !== undefined },
      inspect: { value: (key: string) => {
        const name = fullKey(key);
        const details = owns(scopes, name) && scopes[name];
        if (nested(details)) return { key: name, ...structuredClone(details) };
        const value = read(branch, key);
        return value === undefined ? undefined : { key: name, globalValue: structuredClone(value) };
      } },
      update: { value: async (key: string, value: unknown, target?: boolean | number | null, language?: boolean) => {
        if (!this.source.request || this.source.trusted === undefined || language) {
          this.source.reportUnsupportedApi('workspace.getConfiguration().update', this.owner);
          throw new RpcError('UNSUPPORTED_API', 'El ámbito de configuración solicitado no está disponible.');
        }
        if (!this.source.trusted) throw new RpcError('CANCELLED', 'La carpeta debe ser de confianza.');
        if (![true, false, 1, 2, 3, undefined, null].includes(target)) throw new TypeError('Ámbito inválido.');
        const scope = target === true || target === 1 ? 'user' : 'workspace';
        await this.source.request('configuration.write', {
          key: fullKey(key), scope, clear: value === undefined, value,
        }, this.owner);
      } },
    });
  };

  dispose() { this.changes.dispose(); }
}
