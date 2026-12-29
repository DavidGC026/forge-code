import { virtualScheme } from '../../electron/extensions/domain/virtual-documents.ts';
import type * as Monaco from 'monaco-editor';
import type { DiagnosticsApi, DiagnosticsSnapshot, DiagnosticGroup } from '../../electron/extensions/domain/diagnostics';
import type { Problem } from '../types';

export function extensionProblems(groups: DiagnosticGroup[]): Problem[] {
  return groups.flatMap(group => group.items.map(d => ({
    filePath: group.uri,
    extensionId: group.owner,
    source: d.source || group.owner,
    severity: (d.severity + 1) as Problem['severity'],
    code: d.code,
    message: d.message,
    startLine: d.startLine + 1, startColumn: d.startCharacter + 1,
    endLine: d.endLine + 1, endColumn: d.endCharacter + 1,
  })));
}

export function mergeProblems(existing: Problem[], next: Problem[], target: 'extensions' | 'lsp', file?: string) {
  const retained = existing.filter(p => target === 'extensions' ? !p.extensionId :
    !!p.extensionId || (!!file && p.filePath !== file));
  return retained.concat(next).sort((a, b) => a.filePath.localeCompare(b.filePath) ||
    a.startLine - b.startLine || a.startColumn - b.startColumn || a.severity - b.severity);
}

export class DiagnosticMarkers {
  private latest: DiagnosticsSnapshot = { revision: -1, groups: [] };
  private monaco?: typeof Monaco;
  private modelChanges?: Monaco.IDisposable;
  private publish?: (problems: Problem[]) => void;
  private readonly previous = new WeakSet<Monaco.editor.ITextModel>();

  watch(api: DiagnosticsApi | undefined, publish: (problems: Problem[]) => void) {
    if (!api) return;
    this.publish = publish;
    let active = true;
    const accept = (snapshot: DiagnosticsSnapshot) => {
      if (!active || snapshot.revision <= this.latest.revision) return;
      this.latest = snapshot;
      this.publish?.(extensionProblems(snapshot.groups));
      this.monaco?.editor.getModels().forEach(model => this.mark(model));
    };
    const subscription = api.onChange(accept);
    void api.snapshot().then(accept).catch(() => undefined);
    return () => { active = false; subscription.dispose(); this.publish = undefined; };
  }

  attach(monaco: typeof Monaco) {
    if (this.monaco === monaco) return;
    this.modelChanges?.dispose();
    this.monaco = monaco;
    this.modelChanges = monaco.editor.onDidCreateModel(model => this.mark(model));
    monaco.editor.getModels().forEach(model => this.mark(model));
  }

  private mark(model: Monaco.editor.ITextModel) {
    const monaco = this.monaco;
    if (!monaco || model.isDisposed()) return;
    const levels = monaco.MarkerSeverity;
    const severity = [levels.Error, levels.Warning, levels.Info, levels.Hint];
    const markers: Monaco.editor.IMarkerData[] = [];
    for (const group of this.latest.groups) {
      const uri = group.uri.includes('://') || virtualScheme(group.uri) ? monaco.Uri.parse(group.uri) : monaco.Uri.file(group.uri);
      if (model.uri.toString() !== uri.toString()) continue;
      for (const item of group.items) {
        markers.push({
          startLineNumber: item.startLine + 1, startColumn: item.startCharacter + 1,
          endLineNumber: item.endLine + 1, endColumn: item.endCharacter + 1,
          message: item.message, severity: severity[item.severity], code: item.code,
          source: item.source || group.owner, tags: item.tags,
        });
      }
    }
    if (!markers.length && !this.previous.has(model)) return;
    monaco.editor.setModelMarkers(model, 'forge.extensions', markers);
    if (markers.length) this.previous.add(model);
    else this.previous.delete(model);
  }
}

export const diagnosticMarkers = new DiagnosticMarkers();
