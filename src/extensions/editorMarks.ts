import { virtualScheme } from '../../electron/extensions/domain/virtual-documents.ts';
import type * as Monaco from 'monaco-editor';
import type { DecorationSnapshot, DecorationsApi } from '../../electron/extensions/domain/decorations';
import type { DocumentSyncService } from './documentSync';
import { markStyles, type MarkPalette } from './markStyles';
import { rangeOf } from './language/binding';
import { themeBase, themeColors } from './themePalette';
import type { InstalledExtension } from '../types';

type Model = Monaco.editor.ITextModel;
type Applied = { ids: string[]; css: string };

export class EditorMarks {
  private monaco?: typeof Monaco;
  private docs?: DocumentSyncService;
  private latest: DecorationSnapshot = { revision: -1, groups: [] };
  private palette: MarkPalette = { light: false, colors: {} };
  private applied = new Map<Model, Map<number, Applied>>();
  private listeners: Monaco.IDisposable[] = [];
  private sheet?: HTMLStyleElement;

  watch(api: DecorationsApi | undefined) {
    if (!api) return;
    let active = true;
    const accept = (state: DecorationSnapshot) => {
      if (!active || state.revision <= this.latest.revision) return;
      this.latest = state;
      this.sync();
    };
    const sub = api.onChange(accept);
    void api.snapshot().then(accept).catch(() => undefined);
    return () => { active = false; sub.dispose(); };
  }

  theme(extensions: InstalledExtension[], id: string) {
    const theme = extensions.filter(ext => ext.enabled).flatMap(ext => ext.themes).find(item => item.id === id);
    const base = theme ? themeBase(theme) : id;
    this.palette = { light: base === 'vs' || base === 'hc-light', colors: themeColors(theme) };
    this.sync(true);
  }

  attach(monaco: typeof Monaco, docs: DocumentSyncService) {
    if (this.monaco === monaco) return;
    for (const listener of this.listeners) listener.dispose();
    this.applied.clear();
    this.monaco = monaco;
    this.docs = docs;
    this.listeners = [
      monaco.editor.onDidCreateModel(() => this.sync()),
      monaco.editor.onWillDisposeModel(model => {
        if (this.applied.delete(model)) this.publish();
      }),
    ];
    this.sync();
  }

  private sync(repaint = false) {
    const monaco = this.monaco;
    if (!monaco || (!this.latest.groups.length && !this.applied.size)) return;
    const wanted = new Map<string, typeof this.latest.groups>();
    for (const group of this.latest.groups) {
      const key = (group.uri.includes('://') || virtualScheme(group.uri) ? monaco.Uri.parse(group.uri) : monaco.Uri.file(group.uri)).toString();
      let items = wanted.get(key);
      if (!items) wanted.set(key, items = []);
      items.push(group);
    }
    for (const model of monaco.editor.getModels()) {
      if (model.isDisposed()) continue;
      const groups = wanted.get(model.uri.toString()) ?? [];
      const previous = this.applied.get(model) ?? new Map<number, Applied>();
      if (!previous.size && !groups.length) continue;
      const next = new Map<number, Applied>();
      let version: number | undefined;
      for (const group of groups) {
        const known = previous.get(group.stamp);
        if (known && !repaint) { next.set(group.stamp, known); continue; }
        if (!known) {
          version ??= this.docs?.revisionFor(group.uri, model.getValue());
          if (version !== group.version) continue;
        }
        const styles = markStyles(group, this.palette);
        const decorations = group.marks.map((mark, index) => ({
          // Preserve ranges that Monaco already moved while typing.
          range: (known && model.getDecorationRange(known.ids[index])) ?? model.validateRange(rangeOf(mark)),
          options: styles.render(mark),
        }));
        const ids = model.deltaDecorations(known?.ids ?? [], decorations);
        next.set(group.stamp, { ids, css: styles.css() });
      }
      const remove = [...previous.entries()].flatMap(([key, item]) => next.has(key) ? [] : item.ids);
      if (remove.length) model.deltaDecorations(remove, []);
      if (next.size) this.applied.set(model, next);
      else this.applied.delete(model);
    }
    this.publish();
  }

  private publish() {
    if (!this.applied.size) {
      this.sheet?.remove();
      this.sheet = undefined;
      return;
    }
    if (!this.sheet) {
      this.sheet = document.createElement('style');
      this.sheet.dataset.forge = 'editor-marks';
      document.head.appendChild(this.sheet);
    }
    const css = [...this.applied.values()].flatMap(entries => [...entries.values()].map(item => item.css)).join('\n');
    if (this.sheet.textContent !== css) this.sheet.textContent = css;
  }
}

export const editorMarks = new EditorMarks();
