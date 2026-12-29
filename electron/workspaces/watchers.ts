import { statSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';
import chokidar, { type FSWatcher } from 'chokidar';
import type { WebContents } from 'electron';

type Owner = Pick<WebContents, 'send' | 'isDestroyed'>;
type ActiveWatch = {
  root: string;
  watcher: FSWatcher;
  timer?: ReturnType<typeof setTimeout>;
  change?: { reason: string; path: string };
};

const ignored = new Set(['.git', 'node_modules', 'dist', 'dist-electron', '.DS_Store']);

/** One refresh per burst and per window. A delayed event from an old
 * workspace must never cause a different window's tree or git to reload. */
export class WorkspaceWatchers {
  private readonly watches = new Map<Owner, ActiveWatch>();

  watch(owner: Owner, root: string) {
    if (root && this.watches.get(owner)?.root === root) return;
    this.stop(owner);
    if (!root || !isAbsolute(root) || owner.isDestroyed()) return;
    try {
      if (!statSync(root).isDirectory()) return;
      const watcher = chokidar.watch(root, {
        ignored: candidate => relative(root, candidate).split(sep).some(name => ignored.has(name)),
        ignoreInitial: true, ignorePermissionErrors: true, followSymlinks: false, disableGlobbing: true,
        persistent: true, depth: 20, awaitWriteFinish: { stabilityThreshold: 80, pollInterval: 30 },
      });
      const watch: ActiveWatch = { root, watcher };
      this.watches.set(owner, watch);
      watcher.on('all', (reason, file) => {
        if (this.watches.get(owner) !== watch) return;
        watch.change = { reason, path: file };
        if (watch.timer) return;
        watch.timer = setTimeout(() => {
          watch.timer = undefined;
          if (this.watches.get(owner) === watch && !owner.isDestroyed()) owner.send('fs:changed', watch.change);
        }, 120);
      });
      watcher.on('error', error => console.warn('[forge] Error al observar el proyecto:', error.message));
    } catch {
      console.warn('[forge] No se pudo observar la carpeta del proyecto.');
    }
  }

  stop(owner: Owner) {
    const active = this.watches.get(owner);
    if (!active) return;
    this.watches.delete(owner);
    clearTimeout(active.timer);
    void active.watcher.close().catch(() => undefined);
  }

  closeAll() {
    for (const owner of this.watches.keys()) this.stop(owner);
  }
}
