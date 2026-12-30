/**
 * Build a self-contained staging directory for electron-builder.
 *
 * Copy the resolved production graph into a disposable directory.
 * The installed node_modules tree and development tools stay untouched.
 */
import { stageDependencies } from './stage-dependencies.mjs';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stagingRoot = path.join(root, '.electron-pack');
const stagingNodeModules = path.join(stagingRoot, 'node_modules');

function copyIfExists(from, to) {
  if (!fs.existsSync(from)) {
    throw new Error(`[prepare-pack] required path missing: ${from}`);
  }
  fs.cpSync(from, to, { recursive: true });
}

// Clean staging on every run so stale deps never linger.
if (fs.existsSync(stagingRoot)) {
  fs.rmSync(stagingRoot, { recursive: true, force: true });
}
fs.mkdirSync(stagingNodeModules, { recursive: true });

const appPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

// Minimal package.json for the packaged app (no devDependencies / scripts).
const stagingPkg = {
  name: appPkg.name,
  version: appPkg.version,
  description: appPkg.description,
  main: appPkg.main,
  type: appPkg.type,
  dependencies: appPkg.dependencies,
  build: {
    ...appPkg.build,
    directories: {
      ...(appPkg.build?.directories ?? {}),
      // Keep artifacts at repo-root/release even though we build from staging.
      output: '../release',
    },
  },
};

let electronVersion = appPkg.devDependencies?.electron?.replace(/^\^/, '');
const electronPkgPath = path.join(root, 'node_modules', 'electron', 'package.json');
if (fs.existsSync(electronPkgPath)) {
  electronVersion = JSON.parse(fs.readFileSync(electronPkgPath, 'utf8')).version;
}
if (!electronVersion) {
  throw new Error('[prepare-pack] could not determine electron version — run pnpm install');
}
stagingPkg.build.electronVersion = electronVersion;

copyIfExists(path.join(root, 'dist'), path.join(stagingRoot, 'dist'));
copyIfExists(path.join(root, 'dist-electron'), path.join(stagingRoot, 'dist-electron'));

const graph = stageDependencies(root, stagingRoot);
console.log('[prepare-pack] verified', graph.packages, 'packages and', graph.edges, 'dependency resolutions');

// Fail before packaging an editor that would need a CDN or a workspace
// installation of TypeScript. These are runtime assets, even if tsc also
// happens to be part of the build.
for (const asset of [
  'monaco-editor/min/vs/loader.js',
  'monaco-editor/min/vs/editor/editor.main.js',
  'typescript/lib/tsserver.js',
  'typescript/lib/lib.d.ts',
  'typescript-language-server/lib/cli.mjs',
]) {
  if (!fs.existsSync(path.join(stagingNodeModules, asset))) {
    throw new Error('Falta un recurso del editor: ' + asset);
  }
}

fs.writeFileSync(
  path.join(stagingRoot, 'package.json'),
  JSON.stringify(stagingPkg, null, 2),
);

console.log(`[prepare-pack] staging ready at ${stagingRoot}`);
