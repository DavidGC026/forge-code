import * as path from 'node:path';
import * as fs from 'node:fs';
import { pathToFileUri } from '../contracts/lsp';

// Resolve the path to typescript-language-server's CLI entry. We resolve
// the package's `package.json` (CJS can read JSON) and derive the bin
// path from there. This works even with pnpm's symlink layout.
export function resolveLspCliPath(): string | null {
  try {
    const pkgPath = require.resolve('typescript-language-server/package.json');
    const pkgDir = path.dirname(pkgPath);
    const candidate = path.join(pkgDir, 'lib', 'cli.mjs');
    if (fs.existsSync(candidate)) return candidate;
    // Fallback: read bin from package.json
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
    const binRel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.['typescript-language-server'];
    if (binRel) {
      const p = path.join(pkgDir, binRel);
      if (fs.existsSync(p)) return p;
    }
  } catch {
    /* not installed */
  }
  return null;
}

// Resolve the path to the typescript package (lib/), used so the LSP picks
// up a known-good TS version regardless of what's in the user's workspace.
// tsserver sets `process.noAsar`, so in the packaged app it can only read its
// lib.*.d.ts files from the copy that `asarUnpack` leaves outside the archive.
function resolveTypeScriptLibPath(): string | null {
  try {
    const tsPkgPath = require.resolve('typescript/package.json');
    const tsDir = path.dirname(tsPkgPath);
    const libDir = path.join(tsDir, 'lib').replace(/([\\/]app\.asar)(?=[\\/])/, '$1.unpacked');
    if (fs.existsSync(libDir)) return libDir;
  } catch {
    /* noop */
  }
  return null;
}

export function initialization(workspacePath: string, version: string) {
  const rootUri = pathToFileUri(workspacePath);
  const tsLib = resolveTypeScriptLibPath();
  return {
    processId: process.pid,
    clientInfo: { name: 'Forge Code', version },
    rootUri,
    rootPath: workspacePath,
    workspaceFolders: [{ uri: rootUri, name: path.basename(workspacePath) || 'workspace' }],
    capabilities: {
      textDocument: {
        synchronization: {
          dynamicRegistration: false,
          willSave: false,
          willSaveWaitUntil: false,
          didSave: true,
        },
        completion: {
          dynamicRegistration: false,
          completionItem: {
            snippetSupport: true,
            commitCharactersSupport: false,
            documentationFormat: ['markdown', 'plaintext'],
            deprecatedSupport: true,
            preselectSupport: true,
            insertReplaceSupport: true,
            resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] },
          },
          contextSupport: true,
        },
        hover: {
          dynamicRegistration: false,
          contentFormat: ['markdown', 'plaintext'],
        },
        signatureHelp: {
          dynamicRegistration: false,
          signatureInformation: {
            documentationFormat: ['markdown', 'plaintext'],
            parameterInformation: { labelOffsetSupport: true },
          },
        },
        definition: { dynamicRegistration: false, linkSupport: false },
        references: { dynamicRegistration: false },
        documentSymbol: { dynamicRegistration: false, hierarchicalDocumentSymbolSupport: true },
        publishDiagnostics: { relatedInformation: false, versionSupport: true, tagSupport: { valueSet: [1, 2] } },
      },
      workspace: {
        applyEdit: false,
        workspaceFolders: true,
        symbol: { dynamicRegistration: false, tagSupport: { valueSet: [1] } },
        configuration: true,
        didChangeConfiguration: { dynamicRegistration: false },
        didChangeWatchedFiles: { dynamicRegistration: false },
      },
    },
    initializationOptions: {
      // Point typescript-language-server at our own bundled tsserver so
      // we don't depend on the user's workspace having `typescript`
      // installed. Falls through silently if we couldn't resolve it.
      ...(tsLib
        ? {
            tsserver: {
              // typescript-language-server expects the path to the
              // directory containing tsserver.js (i.e. typescript/lib).
              path: tsLib,
            },
          }
        : {}),
      // Reasonable defaults; users may override later via didChangeConfiguration.
      preferences: {
        includeCompletionsForModuleExports: true,
        includeCompletionsWithInsertText: true,
        allowIncompleteCompletions: true,
        importModuleSpecifierPreference: 'shortest',
        quotePreference: 'auto',
      },
    },
  };
}
