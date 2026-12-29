import { createHash } from 'node:crypto';
import path from 'node:path';
import { ProfileConfig } from '../../profile-config';
import { debugLimits, debugNumber } from '../domain/debug-session';
import { inside } from '../application/execution-target';
import { togglePoint, type Point, type PointStore } from '../application/debug-points';

const keyFor = (root: string) => createHash('sha256').update(path.resolve(root)).digest('hex');

function decode(root: string, stored: unknown): Point[] {
  if (!Array.isArray(stored)) return [];
  const seen = new Set<string>();
  const points: Point[] = [];
  for (const item of stored.slice(0, debugLimits.points)) {
    if (typeof item?.file !== 'string' || item.file.length > 4096 || item.file.includes('\0') ||
        path.isAbsolute(item.file) || !debugNumber(item.line) || !item.line) continue;
    const file = path.resolve(root, item.file);
    const id = JSON.stringify([file, item.line]);
    if (!inside(root, file) || seen.has(id)) continue;
    seen.add(id);
    points.push({ path: file, line: item.line });
  }
  return points;
}

/** Store only relative paths and line numbers in the local profile. Read
 * the current state for every mutation so simultaneous windows don't
 * overwrite one another with an older snapshot. */
export class ProfileBreakpoints implements PointStore {
  private profile: ProfileConfig;
  private listeners = new Set<(root: string, source: object) => void>();

  constructor(filename: () => string) { this.profile = new ProfileConfig(filename); }

  load(root: string) { return decode(root, this.profile.read()[keyFor(root)]); }

  change(root: string, source: object, toggle?: Point) {
    if (toggle && (typeof toggle.path !== 'string' || !path.isAbsolute(toggle.path) || toggle.path.includes('\0') ||
        toggle.path.length > 4096 || !inside(root, toggle.path) || !debugNumber(toggle.line) || !toggle.line)) return false;
    if (toggle) toggle = { path: path.resolve(toggle.path), line: toggle.line };
    const current = this.profile.read();
    const key = keyFor(root);
    const next = togglePoint(decode(root, current[key]), toggle);
    if (!next) return false;
    const saved: Record<string, unknown> = {};
    let budget = 2 * 1024 * 1024;
    if (next.length) {
      saved[key] = next.map(p => ({ file: path.relative(root, p.path), line: p.line }));
      budget -= JSON.stringify(saved[key]).length;
    }
    const recent: [string, unknown][] = [];
    for (const [other, items] of Object.entries(current).reverse()) {
      if (recent.length >= (next.length ? 63 : 64)) break;
      if (key === other || !/^[0-9a-f]{64}$/.test(other) || !Array.isArray(items)) continue;
      const size = JSON.stringify(items).length;
      if (budget < size) continue;
      budget -= size;
      recent.unshift([other, items]);
    }
    this.profile.write({ ...Object.fromEntries(recent), ...saved });
    for (const listener of this.listeners) listener(root, source);
    return true;
  }

  subscribe(listener: (root: string, source: object) => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
}
