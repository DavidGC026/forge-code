import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { LspConnection, type Notify } from './lsp/connection';
import { initialization, resolveLspCliPath } from './lsp/initialize';

export { pathToFileUri } from './contracts/lsp';

function launch(workspace: string) {
  const cli = resolveLspCliPath();
  if (!cli) throw new Error('No se encontró typescript-language-server.');
  return spawn(process.execPath, [cli, '--stdio'], {
    cwd: workspace, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['pipe', 'pipe', 'pipe'],
  });
}

/** One manager per editor window. A newer start/stop supersedes an earlier
 * launch even when the previous server has not acknowledged shutdown yet. */
export class LspManager {
  private generation = 0;
  private connection?: LspConnection;
  private closing = Promise.resolve();

  constructor(
    private readonly notify: Notify,
    private readonly version: string,
    private readonly spawnServer: (workspace: string) => ChildProcessWithoutNullStreams = launch,
  ) {}

  async start(workspace: string): Promise<boolean> {
    const generation = ++this.generation;
    await this.retire();
    if (generation !== this.generation) return false;
    try {
      const child = this.spawnServer(workspace);
      const connection = new LspConnection(child, (method, params) => {
        if (generation === this.generation) this.notify(method, params);
      });
      this.connection = connection;
      await connection.initialize(initialization(workspace, this.version));
      return generation === this.generation && connection.running;
    } catch (error) {
      if (this.generation === generation) {
        console.warn('[forge:lsp] Error de arranque:', error instanceof Error ? error.message : 'error desconocido');
        await this.retire();
      }
      return false;
    }
  }

  request(method: string, params: unknown): Promise<unknown> {
    if (!this.connection?.running) return Promise.reject(new Error('El servidor de lenguaje no está disponible.'));
    return this.connection.request(method, params);
  }

  notification(method: string, params: unknown) {
    this.connection?.notification(method, params);
  }

  stop() {
    this.generation++;
    return this.retire();
  }

  private retire() {
    if (this.connection) {
      const previous = this.connection;
      this.connection = undefined;
      this.closing = previous.close();
    }
    return this.closing;
  }
}
