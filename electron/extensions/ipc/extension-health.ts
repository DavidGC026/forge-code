import { app, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';

import { ProfileConfig } from '../../profile-config';
import { ExtensionHealth } from '../application/extension-health';
import { healthReport, type ReportContext } from '../application/health-report';

export function bindExtensionHealth() {
  const history = new ProfileConfig(() => path.join(app.getPath('userData'), 'extension-incidents.json'));
  let enabled = false;
  let notifying = false;
  const health = new ExtensionHealth({
    read: () => history.read().incidents,
    write: incidents => history.write({ incidents }),
    changed: () => {
      if (!enabled || notifying) return;
      notifying = true;
      setTimeout(() => {
        notifying = false;
        for (const window of BrowserWindow.getAllWindows()) {
          if (!window.webContents.isDestroyed()) window.webContents.send('ext:health:changed');
        }
      }, 250).unref();
    },
  });
  const validate = (event: IpcMainInvokeEvent) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || event.senderFrame !== event.sender.mainFrame) throw new Error('Se requiere una ventana de Forge.');
    return window;
  };
  return {
    health,
    register(context: () => ReportContext) {
      enabled = true;
      ipcMain.handle('ext:health:snapshot', event => {
        validate(event);
        return health.snapshot();
      });
      ipcMain.handle('ext:health:clear', event => {
        validate(event);
        return health.clear();
      });
      ipcMain.handle('ext:health:save', async (event, id?: string) => {
        const window = validate(event);
        if (id !== undefined && (typeof id !== 'string' || !id || id.length > 200))
          throw new Error('Identificador de extensión inválido.');
        const summary = healthReport(health.snapshot(), context(), id);
        const result = await dialog.showSaveDialog(window, {
          title: 'Exportar diagnóstico de extensiones',
          defaultPath: 'forge-extensiones-' + Date.now() + '.json',
          filters: [{ name: 'Diagnóstico JSON', extensions: ['json'] }],
        });
        if (result.canceled || !result.filePath || window.isDestroyed()) return false;
        if (path.extname(result.filePath).toLowerCase() !== '.json') throw new Error('Usa un archivo nuevo con extensión .json.');
        try {
          await fs.writeFile(result.filePath, JSON.stringify(summary, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('Elige otro nombre para conservar el archivo existente.');
          throw new Error('No se pudo guardar el diagnóstico en esa carpeta.');
        }
        return true;
      });
    },
  };
}
