import { BrowserWindow, dialog, type IpcMainInvokeEvent } from 'electron';
import { eligibleRemoteFolder, parseRemoteWorkspaceUri } from '../domain/ssh-workspace';

/** Trust and package transfer are separate native confirmations. The
 * workbench must still be showing the same folder after either dialog. */
export async function confirmSsh(event: IpcMainInvokeEvent, workspace: string,
  current: () => string | undefined, extension?: { id: string; version: string; files: number; bytes: number }) {
  const win = BrowserWindow.fromWebContents(event.sender);
  const check = () => {
    if (!win || win.isDestroyed() || event.sender.isDestroyed() || win.webContents !== event.sender ||
        event.senderFrame !== event.sender.mainFrame || current() !== workspace || !eligibleRemoteFolder(workspace))
      throw new Error('La carpeta SSH cambió. Vuelve a abrir su panel de extensiones.');
  };
  check();
  const { target, path } = parseRemoteWorkspaceUri(workspace);
  const { response } = await dialog.showMessageBox(win!, {
    type: 'warning', title: 'Forge Code · SSH',
    message: extension ? '¿Permitir que ' + extension.id + ' ' + extension.version + ' se ejecute por SSH?' :
      '¿Confías en el contenido de esta carpeta SSH?',
    detail: target + '\n' + path + '\n\n' + (extension
      ? 'Al activarla, Forge copiará ' + extension.files + ' archivos (' + Math.ceil(extension.bytes / 1024) +
        ' KiB) y el entorno de ejecución al servidor. La extensión tendrá los permisos de tu cuenta SSH y podrá leer y modificar el proyecto.'
      : 'Se habilitarán las extensiones compatibles de este equipo. Para copiar y ejecutar una extensión en el servidor tendrás que autorizarla por separado.') +
      '\n\nEl permiso termina al cambiar de carpeta o cerrar Forge.',
    buttons: [extension ? 'Permitir ejecución' : 'Confiar en la carpeta', 'Cancelar'],
    defaultId: 1, cancelId: 1, noLink: true,
  });
  check();
  return response === 0;
}
