import { readCompounds, type Compound } from '../domain/debug';
import { projectJson } from './project-json';

/** Only names leave this reader. The configurations stay in the process of
 * the extension which provides each debugger. */
export async function projectCompounds(root: string): Promise<Compound[]> {
  const json = await projectJson(root, '.vscode', 'launch.json', 1024 * 1024) as { compounds?: unknown } | undefined;
  return readCompounds(json?.compounds);
}
