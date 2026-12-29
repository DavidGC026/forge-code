import fs from 'node:fs';
import path from 'node:path';
import { LocalModuleGraph } from './local-module-graph';
import { checkedFile, moduleIsESM } from './local-module-resolution';

export function loadLocalModule(filename: string, directory = path.dirname(filename), trustedProject?: string) {
  const root = fs.realpathSync(directory);
  const file = fs.realpathSync(filename);
  // A failing CJS child must never cause the parent to be executed a second time.
  if (!moduleIsESM(file, root)) return require(filename);
  checkedFile(root, file);
  let project: string | undefined;
  if (trustedProject && path.isAbsolute(trustedProject)) {
    try { project = fs.realpathSync(trustedProject); } catch { /* closed workspace */ }
  }
  return new LocalModuleGraph(root, project).load(file);
}
