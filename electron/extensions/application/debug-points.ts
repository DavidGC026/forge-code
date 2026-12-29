import path from 'node:path';
import { inside } from './execution-target';
import { debugLimits, debugNumber, type DebugPoint } from '../domain/debug-session';

export type Point = Pick<DebugPoint, 'path' | 'line'>;
export type PointStore = {
  load(root: string): Point[];
  change(root: string, source: object, toggle?: Point): boolean;
  subscribe(listener: (root: string, source: object) => void): () => void;
};
type Options = {
  store?: PointStore;
  workspace(): string | null;
  trusted(): boolean;
  realpath(file: string): Promise<string>;
  file(path: string): Promise<boolean>;
};

export function togglePoint(points: Point[], point?: Point) {
  if (!point) return [];
  const match = (other: Point) => other.line === point.line && other.path === point.path;
  if (points.some(match)) return points.filter(other => !match(other));
  if (points.length >= debugLimits.points) return null;
  return [...points, point];
}

/** Every path is checked again on restore, including paths which became
 * symlinks after a previous run. Pending work belongs to one workspace. */
export class DebugPoints {
  private revision = 0;
  private generation = 0;
  private root: string | null = null;
  private pending?: Promise<void>;
  private points: Point[] = [];
  warning?: string;

  constructor(private options: Options, private changed: () => Promise<void>) {}

  begin(active: boolean) {
    this.generation++;
    this.revision++;
    this.root = active && this.options.trusted() ? this.options.workspace() : null;
    this.pending = undefined;
    this.points = [];
    this.warning = undefined;
    if (this.root && this.options.store) void this.reload(this.root);
  }

  listen() {
    return this.options.store?.subscribe((root, source) => {
      if (source !== this && this.current(root)) void this.reload(root);
    }) ?? (() => {});
  }

  get ready() { return this.pending; }
  get values() { return this.points; }
  private current(root: string) {
    return this.root === root && this.options.workspace() === root && this.options.trusted();
  }

  private async valid(root: string, point: Point, base: string) {
    if (!debugNumber(point?.line) || !point.line || typeof point.path !== 'string' || point.path.length > 4096 ||
        point.path.includes('\0') || !path.isAbsolute(point.path) || !inside(root, point.path)) return false;
    try {
      const real = await this.options.realpath(point.path);
      return inside(base, real) && await this.options.file(real);
    } catch { return false; }
  }

  private reload(root: string) {
    const revision = ++this.revision;
    const restore = async () => {
      const entries = this.options.store!.load(root).slice(0, debugLimits.points);
      const restored: Point[] = [];
      const base = entries.length ? await this.options.realpath(root) : root;
      for (let i = 0; i < entries.length; i += 16) {
        if (revision !== this.revision || !this.current(root)) return;
        const slice = entries.slice(i, i + 16);
        const keep = await Promise.all(slice.map(point => this.valid(root, point, base)));
        slice.forEach(({ path, line }, index) => { if (keep[index]) restored.push({ path, line }); });
      }
      if (revision === this.revision && this.current(root)) {
        this.points = restored;
        this.warning = undefined;
      }
    };
    const work = restore().catch(() => {
      if (revision === this.revision) this.warning = 'No se pudieron recuperar los puntos de interrupción.';
    }).then(async () => {
      if (revision !== this.revision) return;
      this.pending = undefined;
      if (this.current(root)) await this.changed();
    }).catch(() => {
      if (revision === this.revision) this.warning = 'No se pudieron comunicar los puntos al depurador.';
    });
    this.pending = work;
    return work;
  }

  async mark(point?: Point) {
    const root = this.root;
    const generation = this.generation;
    if (!root || !this.current(root)) return false;
    if (point && !await this.valid(root, point, await this.options.realpath(root))) return false;
    if (generation !== this.generation || !this.current(root)) return false;
    if (this.options.store) {
      if (!this.options.store.change(root, this, point)) return false;
      await this.reload(root);
    } else {
      const next = togglePoint(this.points, point);
      if (!next) return false;
      this.points = next;
      await this.changed();
    }
    return generation === this.generation && this.current(root);
  }
}
