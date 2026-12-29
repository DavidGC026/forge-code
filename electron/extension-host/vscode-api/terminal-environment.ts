import { validVariables, type Mutator, type VariableEntry } from '../../extensions/domain/terminal-environment';
import type { Uri } from './primitives';

type Options = Partial<Mutator['options']>;

/** A window has one local root. Collection contents last for the extension
 * activation and never enter the profile or shell command line. */
export class TerminalVariables {
  private data = new Map<string, Mutator>();
  private released = false;
  description?: unknown;
  persistent = false;

  constructor(private send?: (entries: VariableEntry[]) => void, private workspace?: string | null) {}

  getScoped(scope?: { workspaceFolder?: { uri?: Uri } }) {
    const folder = scope?.workspaceFolder;
    if (folder && (folder.uri?.scheme !== 'file' || folder.uri.fsPath !== this.workspace))
      throw new Error('La carpeta no pertenece a esta ventana.');
    return this;
  }

  [Symbol.iterator]() { return this.data.entries(); }
  get(variable: string) { return this.data.get(variable); }

  forEach(callback: (key: string, value: Mutator, collection: TerminalVariables) => void, thisArg?: unknown) {
    for (const [key, value] of this.data) callback.call(thisArg, key, value, this);
  }

  replace(name: string, value: string, options?: Options) { this.set(name, value, 1, options); }
  append(name: string, value: string, options?: Options) { this.set(name, value, 2, options); }
  prepend(name: string, value: string, options?: Options) { this.set(name, value, 3, options); }

  delete(name: string) {
    if (this.data.delete(name)) this.send?.([...this.data]);
  }

  clear() {
    if (this.data.size) {
      this.data.clear();
      this.send?.([]);
    }
  }

  dispose() {
    this.released = true;
    this.clear();
    this.send = undefined;
  }

  private set(name: string, value: string, type: Mutator['type'], options: Options = {}) {
    if (this.released || !this.send) throw new Error('La terminal requiere una carpeta local de confianza.');
    const mutator = Object.freeze({
      type, value,
      options: Object.freeze({
        applyAtProcessCreation: options.applyAtProcessCreation !== false,
        applyAtShellIntegration: options.applyAtShellIntegration === true,
      }),
    });
    const changed = new Map(this.data).set(name, mutator);
    const entries = [...changed];
    if (!validVariables(entries)) throw new Error('Variable de terminal no permitida o demasiado grande.');
    this.data = changed;
    this.send(entries);
  }
}
