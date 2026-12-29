import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const manifest = dir => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
const inTree = (root, dir) => dir.startsWith(root + path.sep);

/** Resolve relative to the package that actually consumes this dependency,
 * including pnpm's peer variants and packages with restrictive exports.
 * Do not fall back to a sibling repository or the global search path. */
function installed(root, directory, name) {
  if (!/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(name)) throw new Error('Nombre inválido de dependencia.');
  const req = createRequire(path.join(directory, 'package.json'));
  for (const base of req.resolve.paths(name) ?? []) {
    const candidate = path.join(base, name);
    if (!inTree(root, candidate) || !fs.existsSync(path.join(candidate, 'package.json'))) continue;
    const found = fs.realpathSync(candidate);
    if (!inTree(root, found)) throw new Error('Dependencia fuera de node_modules: ' + name);
    return found;
  }
}

function dependencies(pkg) {
  const edges = new Map(Object.keys(pkg.dependencies ?? {}).map(name => [name, false]));
  for (const name of Object.keys(pkg.peerDependencies ?? {})) {
    if (!pkg.peerDependenciesMeta?.[name]?.optional) edges.set(name, false);
  }
  for (const name of Object.keys(pkg.optionalDependencies ?? {})) edges.set(name, true);
  return edges;
}

/** Hoist identical resolved packages, nest conflicting versions at the
 * consumer, and verify each edge in the resulting Node resolution graph. */
export function stageDependencies(project, staging) {
  const sourceRoot = path.join(fs.realpathSync(project), 'node_modules');
  const destRoot = path.join(fs.realpathSync(staging), 'node_modules');
  const queue = [{ source: path.dirname(sourceRoot), dest: path.dirname(destRoot) }];
  const edges = [];
  const copies = new Map();
  for (const parent of queue) {
    for (const [name, optional] of dependencies(manifest(parent.source))) {
      const source = installed(sourceRoot, parent.source, name);
      if (!source && optional) continue;
      if (!source) throw new Error('Falta la dependencia requerida ' + name + ' de ' + parent.source);
      edges.push({ parent, name, source });
      const previous = installed(destRoot, parent.dest, name);
      if (previous && copies.get(previous) === source) continue;
      const dest = path.join(previous ? path.join(parent.dest, 'node_modules') : destRoot, name);
      if (copies.has(dest) || copies.size >= 4096) throw new Error('No se pudo resolver el árbol de ' + name);
      fs.cpSync(source, dest, {
        recursive: true, dereference: true,
        filter: entry => !path.relative(source, entry).split(path.sep).includes('node_modules'),
      });
      copies.set(dest, source);
      queue.push({ source, dest });
    }
  }
  for (const { parent, name, source } of edges) {
    const dest = installed(destRoot, parent.dest, name);
    if (!dest || copies.get(dest) !== source) throw new Error('No coincide la versión preparada de ' + name);
  }
  return { packages: copies.size, edges: edges.length };
}
