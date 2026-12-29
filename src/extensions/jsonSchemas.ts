import type * as Monaco from 'monaco-editor';
import type { JsonBinding, JsonResource } from '../../electron/extensions/domain/json-schema';

type Source = { enabled: boolean; jsonValidation?: JsonBinding[] };
type Defaults = typeof Monaco.json.jsonDefaults;
type Schema = NonNullable<Defaults['diagnosticsOptions']['schemas']>[number];
type ReadResources = () => Promise<JsonResource[]>;

/** A single set of Monaco defaults serves every JSON model. Keep all
 * unrelated registrations and invalidate outstanding reads on removal. */
export class JsonSchemaRegistry {
  private revision = 0;
  private previous = '';
  private owner?: Defaults;

  private update(defaults: Defaults, entries: Schema[]) {
    const settings = defaults.diagnosticsOptions;
    const other = (settings.schemas ?? []).filter(item => !item.uri.startsWith('forge-schema://'));
    if (!entries.length && other.length === (settings.schemas?.length ?? 0)) return;
    defaults.setDiagnosticsOptions({ ...settings, enableSchemaRequest: false, schemas: [...other, ...entries] });
  }

  async sync(defaults: Defaults | undefined, extensions: Source[], read: ReadResources) {
    if (!defaults) return;
    const bindings = extensions.flatMap(item => item.enabled ? item.jsonValidation ?? [] : []);
    const key = JSON.stringify(bindings);
    if (this.owner === defaults && this.previous === key) return;
    if (this.owner && this.owner !== defaults) this.update(this.owner, []);
    this.owner = defaults;
    this.previous = key;
    const revision = ++this.revision;
    this.update(defaults, []);
    if (!bindings.length) return;
    try {
      const resources = await read();
      if (revision !== this.revision) return;
      const names = new Set(resources.map(item => item.uri));
      const schemas: Schema[] = resources.map(item => ({ uri: item.uri, schema: item.schema }));
      let index = 0;
      for (const binding of bindings) {
        if (!names.has(binding.uri)) continue;
        // Separate rules for a shared schema keep exclusions local to the
        // extension that declared them.
        schemas.push({ uri: 'forge-schema://match/' + index++, fileMatch: binding.fileMatch, schema: { $ref: binding.uri } });
      }
      this.update(defaults, schemas);
    } catch (error) {
      if (revision === this.revision) {
        this.previous = '';
        console.warn('[forge] No se pudieron aplicar los esquemas JSON.', error);
      }
    }
  }
}

const registry = new JsonSchemaRegistry();

export function applyJsonSchemas(monaco: typeof Monaco, extensions: Source[]) {
  if (!window.electronAPI?.ext?.jsonSchemas) return;
  void registry.sync(monaco.json?.jsonDefaults, extensions, () => window.electronAPI.ext.jsonSchemas());
}
