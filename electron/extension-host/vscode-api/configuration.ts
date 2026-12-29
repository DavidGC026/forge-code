import { resolveLanguage, validLanguageId, type LanguageBlock } from '../../extensions/domain/language-settings';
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

type ChangesByLanguage = Map<string, string[]>;
const blocks = (value: unknown): LanguageBlock[] | undefined =>
  nested(value) && Array.isArray(value.languageBlocks) ? value.languageBlocks : undefined;

export function configurationChanges(before: Values, after: Values, oldScopes: Values, nextScopes: Values) {
  const general = new Set(changedSettings(before, after));
  const languages: ChangesByLanguage = new Map();
  for (const key of changedSettings(oldScopes, nextScopes)) {
    if (general.has(key)) continue;
    const previous = oldScopes[key], next = nextScopes[key];
    if (!nested(previous) || !nested(next)) { general.add(key); continue; }
    const { languageBlocks: _, ...plainBefore } = previous;
    const { languageBlocks: __, ...plainNext } = next;
    if (changedSettings(plainBefore, plainNext).length) { general.add(key); continue; }
    const first = blocks(previous) ?? [], last = blocks(next) ?? [];
    const ids = new Set([...first, ...last].flatMap(group => group.ids));
    for (const id of ids) {
      const from = resolveLanguage(first, id, before[key]);
      const to = resolveLanguage(last, id, after[key]);
      if (JSON.stringify(from) === JSON.stringify(to)) continue;
      if (!languages.has(id)) languages.set(id, []);
      languages.get(id)!.push(key);
    }
  }
  return { keys: [...general], languages };
}

export class HostConfiguration {
  private changes = new EventEmitter<Change>();
  readonly onDidChangeConfiguration: Event<Change> = (...args) => this.changes.event(...args);
  resume() { this.changes = new EventEmitter<Change>(); }
  constructor(private readonly source: SettingsSource, private readonly owner: string,
    private readonly languageOf?: (scope: unknown) => string | undefined) {}

  private language(scope: unknown) {
    const id = nested(scope) && scope.languageId !== undefined ? scope.languageId : this.languageOf?.(scope);
    return validLanguageId(id) ? id : undefined;
  }

  changed(keys: readonly string[], languages: ChangesByLanguage = new Map()) {
    if (!keys.length && !languages.size) return;
    this.changes.fire(Object.freeze({
      affectsConfiguration: (section: string, scope?: unknown) => {
        if (typeof section !== 'string') return false;
        const match = (key: string) => !section || key === section || key.startsWith(section + '.') || section.startsWith(key + '.');
        if (keys.some(match)) return true;
        const id = this.language(scope);
        if (id) return languages.get(id)?.some(match) ?? false;
        return [...languages.values()].some(list => list.some(match));
      },
    }));
  }

  getConfiguration = (section = '', scope?: unknown) => {
    const languageId = this.language(scope);
    const values: Values = { ...this.source.configuration?.() };
    const scopes = this.source.scopes?.() ?? {};
    if (languageId) {
      for (const [name, details] of Object.entries(scopes)) {
        const layers = blocks(details);
        if (layers?.length && owns(values, name)) values[name] = resolveLanguage(layers, languageId, values[name]).value;
      }
    }
    const config = tree(values);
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
        if (nested(details)) {
          const { languageBlocks: _, ...plain } = details;
          const layers = blocks(details);
          const ids = layers && [...new Set(layers.flatMap(layer => layer.ids))].sort();
          const info = languageId && layers ? resolveLanguage(layers, languageId, undefined).details : {};
          return structuredClone({ key: name, ...plain, ...info, ...(ids?.length && { languageIds: ids }) });
        }
        const value = read(branch, key);
        return value === undefined ? undefined : { key: name, globalValue: structuredClone(value) };
      } },
      update: { value: async (key: string, value: unknown, target?: boolean | number | null, language?: boolean) => {
        if (!this.source.request || this.source.trusted === undefined) {
          this.source.reportUnsupportedApi('workspace.getConfiguration().update', this.owner);
          throw new RpcError('UNSUPPORTED_API', 'El ámbito de configuración solicitado no está disponible.');
        }
        if (!this.source.trusted) throw new RpcError('CANCELLED', 'La carpeta debe ser de confianza.');
        if (![true, false, 1, 2, 3, undefined, null].includes(target)) throw new TypeError('Ámbito inválido.');
        const scope = target === true || target === 1 ? 'user' : 'workspace';
        const layers = blocks(scopes[fullKey(key)]);
        const localized = language ?? (!!languageId && layers?.some(block => block.ids.includes(languageId)));
        if (localized && (!layers || !languageId))
          throw new RpcError('INVALID_PAYLOAD', 'Se necesita una preferencia por lenguaje y un lenguaje válido.');
        await this.source.request('configuration.write', {
          key: fullKey(key), scope, ...(localized && { languageId }), clear: value === undefined, value,
        }, this.owner);
      } },
    });
  };

  dispose() { this.changes.dispose(); }
}
