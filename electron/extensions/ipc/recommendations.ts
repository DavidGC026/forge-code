import { type IpcMainInvokeEvent } from 'electron';
import { projectRecommendations } from '../infrastructure/project-recommendations';

type Context = { workspace: string | null; remote: boolean; state: string };

export function registerRecommendations(web: Electron.WebContents, visible: (event: IpcMainInvokeEvent) => string | null | undefined,
  trust: () => Context) {
  web.ipc.handle('ext:recommendations', async (event, expected: unknown) => {
    const allowed = () => {
      const status = trust();
      return event.senderFrame === event.sender.mainFrame && visible(event) === expected &&
        status.workspace === expected && !status.remote && status.state === 'trusted';
    };
    if (!expected || typeof expected !== 'string' || !allowed()) throw new Error('Abre una carpeta local de confianza.');
    const result = await projectRecommendations(expected);
    if (!allowed()) throw new Error('La carpeta o su estado de confianza cambiaron.');
    return result;
  });
}
