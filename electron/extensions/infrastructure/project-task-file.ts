import { readProjectTasks, type ProjectCatalog } from '../domain/project-tasks';
import { projectJson } from './project-json';

/** A Forge task file acts as an explicit project override. Invalid files
 * must not silently fall through to commands from a different source. */
export async function projectTaskFile(root: string): Promise<ProjectCatalog> {
  for (const folder of ['.forge', '.vscode'] as const) {
    try {
      const json = await projectJson(root, folder, 'tasks.json', 1024 * 1024);
      if (json) return readProjectTasks(json, folder, process.platform);
    } catch {
      return { tasks: [], warnings: ['No se pudo leer ' + folder + '/tasks.json.'] };
    }
  }
  return { tasks: [], warnings: [] };
}
