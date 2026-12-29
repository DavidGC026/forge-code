import path from 'node:path';
import { CancellationTokenSource, Disposable, Uri, type CancellationToken } from './vscode-api/primitives';
import type { TextDocument } from './vscode-api/text-document';
import type { FeaturePorts } from './feature-ports';
import type { Panel } from './webviews';
import { viewType, viewToken, type WebResolution } from '../extensions/domain/webviews';
import type { EditorMode } from '../extensions/domain/custom-editors';

type Document = { uri: Uri; dispose(): void };
type Provider = {
  resolveCustomTextEditor?(document: TextDocument, panel: Panel['panel'], token: CancellationToken): unknown;
  openCustomDocument?(uri: Uri, context: { backupId?: string; untitledDocumentData?: Uint8Array },
    token: CancellationToken): Document | Promise<Document>;
  resolveCustomEditor?(document: Document, panel: Panel['panel'], token: CancellationToken): unknown;
  onDidChangeCustomDocument?: unknown;
};
type Options = { retainContextWhenHidden?: boolean };
type Entry = {
  owner: string; mode: EditorMode; provider: Provider; options: Options; tasks: Set<Disposable>; dispose(): void;
};
type Create = (owner: string, event: WebResolution, options: Options, mode: EditorMode) => Promise<Panel>;

export class HostCustomEditors {
  private registrations = new Map<string, Entry>();
  constructor(private ports: FeaturePorts, private create: Create) {}

  api(owner: string) {
    return {
      registerCustomEditorProvider: (type: string, provider: Provider, options?: { webviewOptions?: Options }) => {
        const key = JSON.stringify([owner, type]);
        const text = typeof provider?.resolveCustomTextEditor === 'function';
        const readonly = typeof provider?.openCustomDocument === 'function' &&
          typeof provider.resolveCustomEditor === 'function' && !provider.onDidChangeCustomDocument;
        if (!viewType(type) || (!text && !readonly) || this.registrations.has(key) ||
            [...this.registrations.values()].filter(entry => entry.owner === owner).length >= 32) {
          throw new TypeError('Se requiere un proveedor único de texto o de solo lectura.');
        }
        const entry: Entry = {
          owner, mode: text ? 'text' : 'readonly', provider, tasks: new Set(),
          options: { retainContextWhenHidden: options?.webviewOptions?.retainContextWhenHidden === true },
          dispose: () => {
            if (this.registrations.get(key) !== entry) return;
            this.registrations.delete(key);
            for (const task of entry.tasks) task.dispose();
          },
        };
        this.registrations.set(key, entry);
        return new Disposable(entry.dispose);
      },
    };
  }

  async openWith(owner: string, args: unknown[]) {
    const [uri, type, options] = args;
    if (!(uri instanceof Uri) || uri.scheme !== 'file' || uri.authority || !viewType(type))
      throw new TypeError('Se requiere un archivo local y el tipo de editor.');
    const preserve = (options as { preserveFocus?: boolean })?.preserveFocus === true;
    const opened = await this.ports.send(owner, 'webviews.open', { file: uri.fsPath, type, preserve });
    if (opened !== true) throw new Error('No se pudo abrir el editor solicitado para este archivo.');
  }

  async resolve(owner: string, request: WebResolution) {
    if (request.role !== 'custom' || !viewToken(request.token) || !viewType(request.type) ||
      !request.file || !path.isAbsolute(request.file)) return false;
    const registration = this.registrations.get(JSON.stringify([owner, request.type]));
    if (!registration) return false;
    const { provider, options, mode, tasks } = registration;
    const source = new CancellationTokenSource();
    const uri = Uri.file(request.file);
    let entry: Panel | undefined;
    let document: Document | undefined;
    const release = () => {
      if (!document) return;
      const current = document;
      document = undefined;
      try { current.dispose(); } catch { this.ports.warn(owner, 'Falló el cierre del documento personalizado.'); }
    };
    const task = new Disposable(() => {
      tasks.delete(task);
      source.cancel();
      entry?.panel.dispose();
      release();
      source.dispose();
    });
    tasks.add(task);
    try {
      let text: TextDocument | undefined;
      if (mode === 'text') {
        if (await this.ports.send(owner, 'webviews.prepare', { token: request.token }) !== true) return false;
        text = this.ports.document?.(request.file);
        if (!text || text.isClosed) return false;
      } else {
        document = await provider.openCustomDocument!(uri, {}, source.token);
        if (!(document?.uri instanceof Uri) || document.uri.toString() !== uri.toString() ||
            typeof document.dispose !== 'function') return false;
      }
      if (source.token.isCancellationRequested) return false;
      entry = await this.create(owner, request, options, mode);
      if (source.token.isCancellationRequested) { entry.panel.dispose(); return false; }
      entry.panel.onDidDispose(() => task.dispose());
      if (text) await provider.resolveCustomTextEditor!(text, entry.panel, source.token);
      else await provider.resolveCustomEditor!(document!, entry.panel, source.token);
      await entry.flush();
      if (source.token.isCancellationRequested) return false;
      return true;
    } catch {
      task.dispose();
      return false;
    } finally {
      if (!entry || source.token.isCancellationRequested) {
        task.dispose();
        release();
      }
    }
  }

  release(owner?: string) {
    for (const entry of this.registrations.values()) if (!owner || entry.owner === owner) entry.dispose();
  }
}
