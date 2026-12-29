import Module from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type ts from 'typescript';
import { moduleIsESM, resolveImport, type Resolved } from './local-module-resolution';

type Values = Record<string, unknown>;
type Setter = (values: Values) => void;
type Publish = (name: string | Values, value?: unknown) => unknown;
type Declaration = {
  setters: Setter[];
  execute(): unknown;
};
type Declare = (publish: Publish, context: {
  id: string;
  meta: { url: string; filename: string; dirname: string; resolve(id: string): string };
  import(id: string): Promise<unknown>;
}) => Declaration;
type Unit = {
  values: Values;
  listeners: Set<Setter>;
  deps: Unit[];
  execute?: Declaration['execute'];
  evaluation?: Promise<void>;
};
type Compilable = Module & { _compile(source: string, filename: string): void };

const sourceLimit = 8 * 1024 * 1024;

function commonNamespace(value: unknown) {
  const result: Values = Object.create(null);
  for (const key of Object.keys(Object(value))) {
    if (key === 'default') continue;
    Object.defineProperty(result, key, { enumerable: true, get: () => (value as Values)[key] });
  }
  result.default = value;
  return result;
}

function publisher(unit: Unit): Publish {
  return (name, value) => {
    const updates = typeof name === 'string' ? { [name]: value } : name;
    let changed = false;
    for (const key of Object.keys(updates)) {
      if (key in unit.values && Object.is(unit.values[key], updates[key])) continue;
      unit.values[key] = updates[key];
      changed = true;
    }
    if (changed) for (const setter of unit.listeners) setter(unit.values);
    return typeof name === 'string' ? value : name;
  };
}

// Linking creates all binding objects before evaluation. An import cycle
// observes the partially initialized namespace, not a promise for itself.
async function evaluate(unit: Unit, stack: Set<Unit>): Promise<void> {
  if (stack.has(unit)) return;
  if (unit.evaluation) return unit.evaluation;
  const next = new Set(stack).add(unit);
  const run = async () => {
    for (const dependency of unit.deps) await evaluate(dependency, next);
    if (unit.execute) await unit.execute.call(undefined);
  };
  return unit.evaluation = Promise.resolve().then(run);
}

/** Per-activation, in-memory graph. Electron 28's utility process lacks
 * module.register and vm.SourceTextModule. The System emit preserves live
 * bindings, async execution, dynamic imports and re-exports. No global
 * resolver changes, files on disk or user data in generated URLs. */
export class LocalModuleGraph {
  private readonly units = new Map<string, Unit>();
  private total = 0;
  private readonly compiler: typeof ts = require('typescript');

  constructor(private root: string, private project?: string) {}

  async load(filename: string) {
    const unit = this.link({ id: pathToFileURL(filename).href, filename }, filename, 0);
    await evaluate(unit, new Set());
    return unit.values;
  }

  private link({ id, filename }: Resolved, parent: string, depth: number): Unit {
    const found = this.units.get(id);
    if (found) return found;
    if (depth > 96 || this.units.size >= 768) throw new Error('Demasiadas dependencias de módulos ES.');
    const unit: Unit = { values: Object.create(null), listeners: new Set(), deps: [] };
    this.units.set(id, unit);
    try {
      if (!filename || !moduleIsESM(filename, this.root)) {
        unit.values = commonNamespace(Module.createRequire(parent)(filename ?? id));
      } else {
        this.compile(unit, filename, id, depth);
      }
      return unit;
    } catch (error) {
      this.units.delete(id);
      throw error;
    }
  }

  private compile(unit: Unit, filename: string, url: string, depth: number) {
    const stat = fs.lstatSync(filename);
    this.total += stat.size;
    if (!stat.isFile() || stat.size > sourceLimit || this.total > 4 * sourceLimit)
      throw new Error('Módulo ES no admitido o demasiado grande.');
    const compiler = this.compiler;
    const { outputText, diagnostics } = compiler.transpileModule(fs.readFileSync(filename, 'utf8'), {
      fileName: 'extension.js', reportDiagnostics: true,
      compilerOptions: {
        target: compiler.ScriptTarget.ES2022, module: compiler.ModuleKind.System,
        allowJs: true, moduleDetection: compiler.ModuleDetectionKind.Force,
      },
    });
    if (diagnostics?.some(item => item.category === compiler.DiagnosticCategory.Error))
      throw new Error('No se pudo leer el módulo ES de la extensión.');

    const entry = new Module(filename, module) as Compilable;
    entry.filename = filename;
    entry.paths = Module.createRequire(filename).resolve.paths('vscode') ?? [];
    const resolve = (id: string, dynamic = false) =>
      resolveImport(id, filename, this.root, compiler, dynamic ? this.project : undefined);
    const system = {
      native: undefined as undefined | ((id: string) => Promise<unknown>),
      register: (ids: string[], declare: Declare) => {
        const body = declare(publisher(unit), {
          id: url,
          meta: { url, filename, dirname: path.dirname(filename), resolve: id => resolve(id).id },
          import: async id => {
            const target = resolve(id, true);
            if (target.project) return system.native!(target.id);
            const other = this.link(target, filename, 0);
            await evaluate(other, new Set());
            return other.values;
          },
        });
        unit.execute = body.execute;
        ids.forEach((id, index) => {
          const other = this.link(resolve(id), filename, depth + 1);
          unit.deps.push(other);
          const set = body.setters[index];
          if (set) {
            other.listeners.add(set);
            set(other.values);
          }
        });
      },
    };
    entry.exports = system;
    entry._compile('const System = module.exports; System.native = id => import(id);\n' + outputText, filename);
    if (!unit.execute) throw new Error('Falta la declaración del módulo ES.');
  }
}
