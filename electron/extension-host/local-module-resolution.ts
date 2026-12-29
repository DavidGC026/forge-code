import { isBuiltin, createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type ts from 'typescript';

const inside = (root: string, file: string) => file === root || file.startsWith(root + path.sep);
const fileType = /\.(?:[cm]?js|json|node)$/i;
const manifestLimit = 1024 * 1024;

function readManifest(file: string) {
  try {
    const st = fs.lstatSync(file);
    if (st.isFile() && st.size <= manifestLimit) return fs.readFileSync(file, 'utf8');
  } catch { /* no package at this level */ }
}

export function moduleIsESM(filename: string, root: string) {
  if (filename.endsWith('.mjs')) return true;
  if (!filename.endsWith('.js')) return false;
  let dir = path.dirname(filename);
  while (inside(root, dir) && path.basename(dir) !== 'node_modules') {
    const manifest = readManifest(path.join(dir, 'package.json'));
    if (manifest !== undefined) return JSON.parse(manifest.replace(/^\uFEFF/, '')).type === 'module';
    if (dir === root) break;
    dir = path.dirname(dir);
  }
  return false;
}

export function checkedFile(root: string, file: string) {
  if (!inside(root, file)) throw new Error('El módulo ES está fuera de la extensión.');
  const real = fs.realpathSync(file);
  if (!inside(root, real)) throw new Error('El módulo ES está fuera de la extensión.');
  if (!fileType.test(real) || !fs.statSync(real).isFile()) throw new Error('Tipo de módulo ES no admitido.');
  return real;
}

// Use the compiler's package resolver for the "import" branch of exports,
// including scoped packages and subpaths. Source and declaration files are
// deliberately invisible: this is a JS host, not a TypeScript build tool.
function packageFile(id: string, parent: string, root: string, compiler: typeof ts) {
  const allowed = (file: string) => {
    const full = path.resolve(file);
    try { return inside(root, full) && inside(root, fs.realpathSync(full)); }
    catch { return false; }
  };
  const options = { moduleResolution: compiler.ModuleResolutionKind.Bundler, module: compiler.ModuleKind.ESNext,
    allowJs: true, resolveJsonModule: true, noDtsResolution: true };
  const result = compiler.resolveModuleName(id, parent, options, {
    fileExists: file => fileType.test(file) && allowed(file) && compiler.sys.fileExists(file),
    directoryExists: file => allowed(file) && compiler.sys.directoryExists(file),
    readFile: file => path.basename(file) === 'package.json' && allowed(file) ? readManifest(file) : undefined,
  }, undefined, undefined, compiler.ModuleKind.ESNext);
  const target = result.resolvedModule?.resolvedFileName;
  return target ? path.resolve(target) : createRequire(parent).resolve(id);
}

export type Resolved = { id: string; filename?: string; project?: boolean };

export function resolveImport(id: string, parent: string, root: string, compiler: typeof ts, project?: string): Resolved {
  if (typeof id !== 'string' || !id || id.length > 8192 || id.includes('\0'))
    throw new Error('Identificador de módulo ES inválido.');
  if (id === 'vscode' || isBuiltin(id)) return { id };
  let file: string;
  let suffix = '';
  if (id.startsWith('file:') || id.startsWith('./') || id.startsWith('../') || path.isAbsolute(id)) {
    const url = path.isAbsolute(id) ? pathToFileURL(id) : new URL(id, pathToFileURL(parent));
    file = fileURLToPath(url);
    suffix = url.search + url.hash;
    // A formatter can dynamically import a project-local implementation.
    // Keep that import native and only honor explicit paths in a trusted root.
    if (project && !inside(root, file) && (id.startsWith('file:') || path.isAbsolute(id))) {
      const filename = checkedFile(project, file);
      return { id: pathToFileURL(filename).href + suffix, filename, project: true };
    }
  } else {
    if (/^[a-z][a-z+.-]*:/i.test(id)) throw new Error('Protocolo de módulo ES no admitido.');
    file = packageFile(id, parent, root, compiler);
  }
  const filename = checkedFile(root, file);
  return { id: pathToFileURL(filename).href + suffix, filename };
}
