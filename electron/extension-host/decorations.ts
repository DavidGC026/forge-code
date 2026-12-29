import { utf8Size } from './bytes';
import { currentExtension } from './owner';
import type { TextDocument } from './vscode-api/text-document';
import type { Range } from './vscode-api/primitives';
import { span } from './vscode-api/spans';
import { markdown } from './vscode-api/provider-text';
import {
  MAX_MARKS, markOptions, renderOptions, type MarkOptions, type Mark, type DecorationChange,
} from '../extensions/domain/decorations';

export const OverviewRulerLane = Object.freeze({ Left: 1, Center: 2, Right: 4, Full: 7 });
export const DecorationRangeBehavior = Object.freeze({ OpenOpen: 0, ClosedClosed: 1, OpenClosed: 2, ClosedOpen: 3 });

type Type = { key: string; dispose(): void };
type Entry = { owner: string; id: number; options: MarkOptions };
type Instance = Range | { range: Range; hoverMessage?: unknown; renderOptions?: Mark['render'] };
type Pending = { type: Type; document: TextDocument; update: Extract<DecorationChange, { op: 'set' }> };

/** Text editors are shared. A decoration type is a capability bound to
 * its creator, not a string identifier another extension can fabricate. */
export class HostDecorations {
  private next = 1;
  private types = new Map<Type, Entry>();
  private pending = new Map<string, Pending>();

  constructor(private send: (owner: string, message: DecorationChange) => void) {}

  create(owner: string, options: MarkOptions) {
    if ([...this.types.values()].filter(item => item.owner === owner).length >= 128) {
      throw new Error('Se alcanzó el límite de estilos de esta extensión.');
    }
    const id = this.next++;
    const type: Type = Object.freeze({
      key: 'forge.mark.' + id,
      dispose: () => {
        if (!this.types.delete(type)) return;
        this.send(owner, { op: 'dispose', id });
      },
    });
    this.types.set(type, { owner, id, options: markOptions(options) });
    return type;
  }

  set(document: TextDocument, token: unknown, values: unknown) {
    const type = token as Type;
    const style = this.types.get(type);
    if (!style || style.owner !== currentExtension() || document.isClosed || !Array.isArray(values)) return;
    const marks: Mark[] = [];
    let bytes = 0;
    for (const item of values.slice(0, MAX_MARKS) as Instance[]) {
      if (!item || typeof item !== 'object') continue;
      const instance = 'range' in item ? item : undefined;
      const range = span(instance?.range ?? item as Range);
      if (!range) continue;
      const value = instance?.hoverMessage;
      const hover = value && (Array.isArray(value) ? value.slice(0, 8) : [value])
        .map(content => markdown(content)?.slice(0, 2048)).filter((s): s is string => !!s);
      const mark: Mark = { ...range,
        ...(Array.isArray(hover) && hover.length && { hover }),
        ...(instance?.renderOptions && { render: renderOptions(instance.renderOptions) }),
      };
      bytes += utf8Size(JSON.stringify(mark));
      if (bytes > 960 * 1024) break;
      marks.push(mark);
    }
    const uri = document.fileName;
    const { id, options } = style;
    const key = JSON.stringify([id, uri]);
    if (!this.pending.size) queueMicrotask(() => this.flush());
    this.pending.set(key, { type, document, update: { op: 'set', id, uri, version: document.version, options, marks } });
  }

  private flush() {
    const pending = this.pending;
    this.pending = new Map();
    for (const { type, document, update } of pending.values()) {
      const style = this.types.get(type);
      if (!style || document.isClosed || document.version !== update.version) continue;
      this.send(style.owner, update);
    }
  }

  release(owner?: string) {
    for (const [type, item] of this.types) if (!owner || owner === item.owner) type.dispose();
  }
}
