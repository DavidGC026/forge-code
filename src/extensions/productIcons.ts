import type { IconBundle, ProductIconTheme, ProductIcons } from '../../electron/extensions/domain/product-icons';

type Source = { enabled: boolean; productIcons?: ProductIcons };
export type Glyph = { family: string; glyph: string };
type Font = { family: string; dispose(): void };
type Load = (data: string) => Promise<Font | null>;

export function productTheme(extensions: Source[], active: string | null): ProductIconTheme | undefined {
  if (!active) return;
  for (const source of extensions) {
    if (!source.enabled) continue;
    const theme = source.productIcons?.themes.find(option => option.id === active);
    if (theme) return theme;
  }
}

let counter = 1;
export async function loadFace(data: string): Promise<Font | null> {
  if (!/^data:font\/(?:woff2?|ttf|otf);base64,/.test(data) || data.length > 3 * 1024 * 1024) return null;
  try {
    const source = Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), ch => ch.charCodeAt(0));
    const family = 'ForgeSymbol' + counter++;
    const face = new FontFace(family, source);
    await face.load();
    document.fonts.add(face);
    return { family, dispose: () => { document.fonts.delete(face); } };
  } catch { return null; }
}

/** Keep fonts and their glyph table in the same generation. A slow load
 * for a previous theme cannot replace the current user's selection. */
export class IconRegistry {
  private generation = 0;
  private listeners = new Set<() => void>();
  private symbols = new Map<string, Glyph | string>();
  private chosen = new Map<string, Glyph | string>();
  private loaded: Font[] = [];
  private version = 0;
  private readonly load: Load;
  constructor(load: Load = loadFace) { this.load = load; }
  snapshot = () => this.version;
  subscribe = (callback: () => void) => {
    this.listeners.add(callback);
    return () => { this.listeners.delete(callback); };
  };

  resolve(key: string, builtin: (name: string) => boolean): Glyph | string | undefined {
    const seen = new Set<string>();
    let name = key;
    while (!seen.has(name) && seen.size < 16) {
      seen.add(name);
      const themed = this.chosen.get(name);
      if (!themed && builtin(name)) return name;
      const fallback: Glyph | string | undefined = themed ?? this.symbols.get(name);
      if (typeof fallback !== 'string') return fallback;
      name = fallback;
    }
  }

  async apply(extensions: Source[], active: string | null) {
    const generation = ++this.generation;
    const theme = productTheme(extensions, active);
    const symbols = new Map<string, Glyph | string>();
    const chosen = new Map<string, Glyph | string>();
    const assets = new Map<string, Promise<Font | null>>();
    const register = (bundle: IconBundle, target: Map<string, Glyph | string>) => {
      const fonts = bundle.fonts.map(data => {
        const saved = assets.get(data);
        if (saved) return saved;
        if (assets.size >= 32) return Promise.resolve(null);
        const pending = this.load(data).catch(() => null);
        assets.set(data, pending);
        return pending;
      });
      return async () => {
        const faces = await Promise.all(fonts);
        for (const [name, value] of bundle.definitions) {
          if (target.has(name)) continue;
          if (typeof value === 'string') target.set(name, value);
          else {
            const face = faces[value.font];
            if (face) target.set(name, { family: face.family, glyph: value.glyph });
          }
        }
      };
    };
    const tasks: (() => Promise<void>)[] = [];
    if (theme) tasks.push(register(theme, chosen));
    for (const ext of extensions) {
      if (ext.enabled && ext.productIcons?.defaults.definitions.length) tasks.push(register(ext.productIcons.defaults, symbols));
    }
    for (const run of tasks) await run();
    const loaded = (await Promise.all(assets.values())).filter((face): face is Font => !!face);
    if (generation !== this.generation) { loaded.forEach(face => face.dispose()); return; }
    this.loaded.forEach(face => face.dispose());
    this.loaded = loaded;
    this.symbols = symbols;
    this.chosen = chosen;
    this.version++;
    this.listeners.forEach(callback => callback());
  }
}

export const productIcons = new IconRegistry();
