import Module from 'node:module';
import * as fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type ts from 'typescript';

type Compilable = Module & { _compile(source: string, filename: string): void };
const sourceLimit = 8 * 1024 * 1024;

/** Electron 28's utility process cannot install an ESM resolve hook for
 * 'vscode'. Lower the bundled entry's static imports in memory. Module
 * resolution, attribution and dynamic imports retain the original filename. */
function bundledModule(filename: string) {
  const stat = fs.lstatSync(filename);
  if (!stat.isFile() || stat.size > sourceLimit) throw new Error('Entrada ESM no admitida o demasiado grande.');
  const compiler: typeof ts = require('typescript');
  const source = fs.readFileSync(filename, 'utf8');
  const meta: ts.TransformerFactory<ts.SourceFile> = context => {
    const visit: ts.Visitor = node => {
      if (compiler.isPropertyAccessExpression(node) && compiler.isMetaProperty(node.expression) &&
          node.expression.keywordToken === compiler.SyntaxKind.ImportKeyword && node.name.text === 'url') {
        return context.factory.createStringLiteral(pathToFileURL(filename).href);
      }
      return compiler.visitEachChild(node, visit, context);
    };
    return file => compiler.visitEachChild(file, visit, context);
  };
  const { outputText, diagnostics } = compiler.transpileModule(source, {
    fileName: 'extension.cts', reportDiagnostics: true,
    compilerOptions: {
      target: compiler.ScriptTarget.ES2022, module: compiler.ModuleKind.NodeNext,
      esModuleInterop: true, verbatimModuleSyntax: true,
    },
    transformers: { before: [meta] },
  });
  if (diagnostics?.some(item => item.category === compiler.DiagnosticCategory.Error))
    throw new Error('No se pudo leer la entrada ESM de la extensión.');
  const entry = new Module(filename, module) as Compilable;
  entry.filename = filename;
  entry.paths = Module.createRequire(filename).resolve.paths('vscode') ?? [];
  const cache = require.cache;
  cache[filename] = entry;
  try {
    entry._compile(outputText, filename);
    entry.loaded = true;
    return entry.exports;
  } catch (error) {
    if (cache[filename] === entry) delete cache[filename];
    throw error;
  }
}

export function loadLocalModule(filename: string) {
  const cached = require.cache[filename];
  if (cached) return cached.exports;
  if (filename.endsWith('.mjs')) return bundledModule(filename);
  try { return require(filename); }
  catch (error) {
    // Never re-execute a CJS activation which threw while loading a child.
    if ((error as NodeJS.ErrnoException)?.code !== 'ERR_REQUIRE_ESM' ||
        !filename.endsWith('.js') || !(error instanceof Error) ||
        !error.message.startsWith('require() of ES Module ' + filename + ' ')) throw error;
    return bundledModule(filename);
  }
}
