import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { JsonBinding, JsonResource, JsonValidation } from '../domain/json-schema';
import { parseJsonc } from './jsonc';

type Owner = { id: string; version: string; dir: string; sha256?: string; enabled: boolean; jsonValidation?: JsonValidation[] };
type Bundle = { bindings: JsonBinding[]; resources: JsonResource[]; size: number };
type Address = { builtin: boolean; name: string };
const root = path.resolve(__dirname, '../../assets/schemastore');
const fileLimit = 1024 * 1024;
const totalLimit = 16 * fileLimit;
const unsupported = () => new Error('Referencia de esquema no admitida.');

function address(value: string, from?: Address): Address {
  const builtin = /^https:\/\/(?:json|www)\.schemastore\.org\/(eslintrc|prettierrc|partial-eslint-plugins)(?:\.json)?$/i.exec(value);
  if (builtin) return { builtin: true, name: builtin[1].toLowerCase() + '.json' };
  if (!value || value.length > 512 || /[\\\0-\x1f\x7f:%?#]/.test(value) || value.startsWith('/')) throw unsupported();
  const name = path.posix.normalize(path.posix.join(from ? path.posix.dirname(from.name) : '', value));
  if (!name.endsWith('.json') && !name.endsWith('.jsonc')) throw unsupported();
  if (name.split('/').includes('..')) throw unsupported();
  if (from?.builtin && name !== 'partial-eslint-plugins.json') throw unsupported();
  return { name, builtin: !!from?.builtin };
}

function source(dir: string, name: string, budget: number) {
  const base = fs.realpathSync(dir);
  const file = path.join(base, name);
  if (!file.startsWith(base + path.sep) || fs.realpathSync(file) !== file) throw unsupported();
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > Math.min(fileLimit, budget)) throw unsupported();
  const text = fs.readFileSync(file, 'utf8');
  return { schema: parseJsonc(text), size: Buffer.byteLength(text) };
}

/** Use private resource URIs. Rewrite references only inside a bounded
 * local graph and ship the graph to Monaco with network requests disabled. */
function collect(entry: Owner, key: string): Bundle {
  const resources = new Map<string, JsonResource>();
  const bindings: JsonBinding[] = [];
  let size = 0;
  const namespace = createHash('sha256').update(key).digest('hex');
  let nodes = 0;
  for (const contribution of entry.jsonValidation ?? []) {
    const pending = new Map<string, JsonResource>();
    let added = 0;
    function load(location: Address): string {
      const uri = 'forge-schema://' + (location.builtin ? 'store' : namespace) + '/' +
        location.name.split('/').map(encodeURIComponent).join('/');
      if (resources.has(uri) || pending.has(uri)) return uri;
      if (resources.size + pending.size >= 32 || nodes > 50000) throw unsupported();
      const data = source(location.builtin ? root : entry.dir, location.name, 2 * fileLimit - size - added);
      added += data.size;
      pending.set(uri, { uri, schema: data.schema });
      function rewrite(value: unknown, depth: number) {
        if (++nodes > 50000 || depth > 64) throw unsupported();
        if (!value || typeof value !== 'object') return;
        const obj = value as Record<string, unknown>;
        if (typeof obj.$id === 'string') delete obj.$id;
        const ref = obj.$ref;
        if (typeof ref === 'string' && ref && !ref.startsWith('#')) {
          const at = ref.indexOf('#');
          const target = at < 0 ? ref : ref.slice(0, at);
          obj.$ref = load(address(target, location)) + (at < 0 ? '' : ref.slice(at));
        }
        for (const child of Object.values(obj)) rewrite(child, depth + 1);
      }
      rewrite(data.schema, 0);
      return uri;
    }
    try {
      const uri = load(address(contribution.url));
      for (const [id, item] of pending) resources.set(id, item);
      size += added;
      bindings.push({ uri, fileMatch: contribution.fileMatch });
    } catch { /* Unsupported or missing resource: report a partial contribution. */ }
  }
  return { bindings, resources: [...resources.values()], size };
}

/** Installed versions are immutable. Keep heavy schema bodies out of the
 * inventory IPC and serve them only to an attached Monaco instance. */
export class JsonSchemas {
  private cache = new Map<string, Bundle>();
  private bytes = 0;

  read(entry: Owner): Bundle {
    if (!entry.jsonValidation?.length) return { bindings: [], resources: [], size: 0 };
    const key = JSON.stringify([entry.id, entry.version, entry.dir, entry.sha256]);
    const existing = this.cache.get(key);
    if (existing) return existing;
    const result = collect(entry, key);
    while (this.cache.size >= 256 || this.bytes + result.size > totalLimit) {
      const id = this.cache.keys().next().value!;
      this.bytes -= this.cache.get(id)!.size;
      this.cache.delete(id);
    }
    this.cache.set(key, result);
    this.bytes += result.size;
    return result;
  }

  resources(owners: readonly Owner[]) {
    const output = new Map<string, JsonResource>();
    let remaining = totalLimit;
    for (const owner of owners) {
      if (!owner.enabled || !owner.jsonValidation?.length) continue;
      const bundle = this.read(owner);
      if (bundle.size > remaining) throw new Error('El conjunto de esquemas JSON excede los 16 MiB.');
      remaining -= bundle.size;
      for (const item of bundle.resources) output.set(item.uri, item);
    }
    return [...output.values()];
  }
}
