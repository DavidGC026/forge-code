import { ipcMain, type WebContents } from 'electron';
import { isAbsolute } from 'node:path';
import { leerArchivo, escribirArchivo, previewFile } from './agent-files';
import { listarCarpeta, buscarEnProyecto, reemplazarEnProyecto, collectInitContext, snapshotFolder,
  readFileSafe, fileExists } from '../agent-tools';

export function registerAgentTools(workspaces: WeakMap<WebContents, string>) {
  function register<T extends unknown[], R>(name: string, run: (workspace: string, ...args: T) => R) {
    ipcMain.handle('agent:' + name, (event, workspace: string, ...args: T) => {
      if (event.senderFrame !== event.sender.mainFrame || !workspace || workspaces.get(event.sender) !== workspace)
        throw new Error('El proyecto abierto ya no coincide con la solicitud.');
      if (!isAbsolute(workspace)) throw new Error('Las herramientas del agente requieren un proyecto local.');
      return run(workspace, ...args);
    });
  }
  register('leerArchivo', leerArchivo);
  register('escribirArchivo', escribirArchivo);
  register('previewFile', previewFile);
  register('listarCarpeta', listarCarpeta);
  register('buscarEnProyecto', buscarEnProyecto);
  register('reemplazarEnProyecto', reemplazarEnProyecto);
  register('initContext', collectInitContext);
  register('snapshotFolder', (workspace, folder: string) => snapshotFolder(workspace, folder));
  register('fileExists', fileExists);
  register('readFileSafe', readFileSafe);
}
