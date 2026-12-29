import { OwnedEvents } from './owned-events';
import { EventEmitter, Range, Uri } from './primitives';
import { resourcePath } from './resource-uri';
import { DIAGNOSTICS_PER_FILE, sanitizeDiagnostic, type DiagnosticUpdate } from '../../extensions/domain/diagnostics';

export class Location {
  readonly range: Range;
  constructor(readonly uri: Uri, rangeOrPosition: Range | Range['start']) {
    this.range = 'start' in rangeOrPosition ? rangeOrPosition : new Range(rangeOrPosition, rangeOrPosition);
  }
}

export class DiagnosticRelatedInformation {
  constructor(public location: Location, public message: string) {}
}

export class Diagnostic {
  source?: string;
  code?: string | number | { value: string | number; target: Uri };
  relatedInformation?: DiagnosticRelatedInformation[];
  tags?: number[];
  constructor(public range: Range, public message: string, public severity = 0) {}
}

type Entry = [Uri, readonly Diagnostic[] | undefined];
type RecordOfFile = { uri: Uri; diagnostics: readonly Diagnostic[]; version: number | null };
type GetVersion = (uri: string) => number | null;

class DiagnosticCollection {
  private readonly files = new Map<string, RecordOfFile>();
  private active = true;
  constructor(
    readonly name: string, readonly owner: string, private readonly version: GetVersion,
    private readonly changed: (uri: Uri) => void, private readonly release: () => void,
  ) {}

  set(resource: Uri | readonly Entry[], diagnostics?: readonly Diagnostic[]) {
    if (!this.active) return;
    const entries: readonly Entry[] = Array.isArray(resource) ? resource : [[resource as Uri, diagnostics]];
    const updates = new Map<string, { uri: Uri; items: Diagnostic[] }>();
    for (const [uri, next] of entries) {
      const key = resourcePath(uri);
      const items = updates.get(key)?.items ?? [];
      if (!next?.length) items.length = 0;
      else for (const d of next) {
        if (items.length === DIAGNOSTICS_PER_FILE) break;
        items.push(d);
      }
      updates.set(key, { uri, items });
    }
    for (const [key, { uri, items }] of updates) {
      if (!items.length) { this.delete(uri); continue; }
      if (!this.files.has(key) && this.files.size >= 2048) continue;
      this.files.set(key, { uri, diagnostics: Object.freeze(items), version: this.version(key) });
      this.changed(uri);
    }
  }

  delete(uri: Uri) {
    if (this.files.delete(resourcePath(uri))) this.changed(uri);
  }
  get(uri: Uri) { return this.files.get(resourcePath(uri))?.diagnostics ?? Object.freeze([]); }
  has(uri: Uri) { return this.files.has(resourcePath(uri)); }
  clear() {
    const entries = [...this.files.values()];
    this.files.clear();
    for (const entry of entries) this.changed(entry.uri);
  }
  *[Symbol.iterator](): IterableIterator<[Uri, readonly Diagnostic[]]> {
    for (const { uri, diagnostics } of this.files.values()) yield [uri, diagnostics];
  }
  forEach(callback: (uri: Uri, list: readonly Diagnostic[], collection: DiagnosticCollection) => void, thisArg?: unknown) {
    for (const [uri, diagnostics] of this) callback.call(thisArg, uri, diagnostics, this);
  }
  current(uri: string) {
    const file = this.files.get(uri);
    return file?.version === this.version(uri) ? file?.diagnostics : undefined;
  }
  dispose() {
    if (!this.active) return;
    this.active = false;
    this.clear();
    this.release();
  }
}

function convert(d: Diagnostic) {
  if (!d?.range?.start || !d.range.end) return null;
  const { start, end } = d.range;
  const code = typeof d.code === 'object' ? d.code?.value : d.code;
  return sanitizeDiagnostic({
    startLine: start.line, startCharacter: start.character, endLine: end.line, endCharacter: end.character,
    severity: d.severity ?? 0, message: d.message, source: d.source, tags: d.tags,
    code: code === undefined ? undefined : String(code),
  });
}

/** Diagnostic objects stay in Node. Publish only bounded, plain marker data
 * and reconcile collections sharing the same name by object identity. */
export class HostDiagnostics {
  private readonly callbacks = new OwnedEvents();
  private readonly collections = new Set<DiagnosticCollection>();
  private readonly updates = new Map<string, Map<string, Uri>>();
  private readonly events = new EventEmitter<{ uris: readonly Uri[] }>();
  private scheduled = false;
  private number = 0;

  constructor(private readonly version: GetVersion, private readonly send: (owner: string, update: DiagnosticUpdate) => void) {}

  api(owner: string) {
    return {
      createDiagnosticCollection: (name?: string) => {
        if (this.collections.size >= 256) throw new Error('Límite de colecciones de diagnósticos.');
        const collection = new DiagnosticCollection(name || owner + '-' + ++this.number, owner, this.version,
          uri => this.queue(owner, uri), () => this.collections.delete(collection));
        this.collections.add(collection);
        return collection;
      },
      getDiagnostics: (uri?: Uri) => uri ? this.forUri(resourcePath(uri)) : this.all(),
      onDidChangeDiagnostics: this.callbacks.wrap(owner, this.events.event),
    };
  }

  forUri(path: string, owner?: string) {
    const result: Diagnostic[] = [];
    for (const collection of this.collections) {
      if (owner && owner !== collection.owner) continue;
      const items = collection.current(path);
      if (items) result.push(...items);
    }
    return result;
  }

  private all() {
    const result = new Map<string, [Uri, Diagnostic[]]>();
    for (const collection of this.collections) {
      for (const [uri] of collection) {
        const path = resourcePath(uri);
        if (result.has(path)) continue;
        const diagnostics = this.forUri(path);
        if (diagnostics.length) result.set(path, [uri, diagnostics]);
      }
    }
    return [...result.values()];
  }

  private queue(owner: string, uri: Uri) {
    const updates = this.updates.get(owner) ?? new Map();
    updates.set(resourcePath(uri), uri);
    this.updates.set(owner, updates);
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => this.flush());
  }

  private flush() {
    this.scheduled = false;
    const changed = new Map<string, Uri>();
    const updates = [...this.updates];
    this.updates.clear();
    for (const [owner, files] of updates) {
      for (const [uri, resource] of files) {
        changed.set(uri, resource);
        const items = this.forUri(uri, owner).slice(0, DIAGNOSTICS_PER_FILE)
          .map(convert).filter((value): value is NonNullable<typeof value> => !!value);
        this.send(owner, { uri, version: this.version(uri), items });
      }
    }
    if (changed.size) this.events.fire({ uris: [...changed.values()] });
  }

  release(owner: string) {
    this.callbacks.release(owner);
    for (const c of this.collections) if (c.owner === owner) c.dispose();
  }
  dispose() {
    for (const c of this.collections) c.dispose();
    this.updates.clear();
    this.callbacks.release();
    this.events.dispose();
  }
}
