import type { FeaturePorts } from './feature-ports';
import { asExtension } from './owner';
import { CancellationTokenSource, type Uri } from './vscode-api/primitives';
import { TestRunRequest, type TestItem, type TestTag, type RunProfile } from './vscode-api/test-types';
import { testLimits, testText, type TestRequest, type TestUpdate } from '../extensions/domain/testing';
import { observed, TestTree } from './test-tree';
import { TestRuns } from './test-runs';

type Refresh = (token: CancellationTokenSource['token']) => void | PromiseLike<void>;
type Resolve = (item?: TestItem) => void | PromiseLike<void>;
type Options = {
  trusted: boolean;
  notify(update: TestUpdate): void;
  remove(): void;
  warn(): void;
};

class Controller {
  private tree = new TestTree(() => this.schedule());
  private runs = new TestRuns(this.tree, () => this.schedule(), error => { this.error = error; });
  private profiles = new Map<number, RunProfile>();
  private next = 1;
  private revision = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private refreshing?: CancellationTokenSource;
  private resolved = false;
  private disposed = false;
  private error?: string;
  private label: string;
  private resolve?: Resolve;
  private refresh?: Refresh;

  constructor(readonly id: string, label: string, private handle: number, private options: Options) {
    this.label = label;
    this.schedule();
  }
  private check() {
    if (this.disposed) throw new Error('Controlador de pruebas cerrado.');
    if (!this.options.trusted) throw new Error('Las pruebas requieren una carpeta de confianza.');
  }
  private schedule() {
    if (this.disposed || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      try { this.publish(); } catch { this.options.warn(); }
    }, 25);
    this.timer.unref?.();
  }
  private publish() {
    this.options.notify({ handle: this.handle, revision: ++this.revision, data: {
      ...this.tree.snapshot(), coverage: this.runs.coverage.snapshot(), coverageTruncated: this.runs.coverage.truncated,
      label: testText(this.label) || this.id,
      busy: !!this.refreshing, running: this.runs.active, resolved: this.resolved || !this.resolve,
      watching: [...this.profiles].find(([, profile]) => profile === this.runs.watching)?.[0],
      refresh: !!this.refresh || !!this.resolve, error: this.error, output: this.runs.output,
      profiles: [...this.profiles].map(([key, profile]) => ({
        key, label: testText(profile.label), kind: profile.kind, preferred: !!profile.isDefault,
        continuous: !!profile.supportsContinuousRun, configure: !!profile.configureHandler, tag: testText(profile.tag?.id, 128),
      })),
    } });
  }

  api() {
    const controller = this;
    return {
      id: this.id, items: this.tree.roots,
      get label() { return controller.label; },
      set label(text: string) { controller.label = text; controller.schedule(); },
      get resolveHandler() { return controller.resolve; },
      set resolveHandler(fn: Resolve | undefined) { controller.resolve = fn; controller.resolved = false; controller.schedule(); },
      get refreshHandler() { return controller.refresh; },
      set refreshHandler(fn: Refresh | undefined) { controller.refresh = fn; controller.schedule(); },
      createTestItem: (id: string, label: string, uri?: Uri) => this.tree.create(id, label, uri),
      createTestRun: (request: TestRunRequest, name?: string, persist?: boolean) => {
        this.check();
        return this.runs.create(request, name, persist);
      },
      createRunProfile: (label: string, kind: number, fn: RunProfile['runHandler'], preferred = false,
        tag?: TestTag, continuous = false) => {
        if (!testText(label) || typeof fn !== 'function' || ![1, 2, 3].includes(kind) ||
            this.disposed || this.profiles.size >= testLimits.profiles) throw new Error('Perfil de pruebas inválido.');
        const key = this.next++;
        const profile = observed<RunProfile>({
          label, kind, tag, runHandler: fn, isDefault: preferred, supportsContinuousRun: continuous,
          dispose: () => {
            if (!this.profiles.delete(key)) return;
            this.runs.coverage.release(undefined, profile);
            if (this.runs.watching === profile) this.runs.cancel();
            this.schedule();
          },
        }, () => {
          if (this.runs.watching === profile && !profile.supportsContinuousRun) this.runs.cancel();
          this.schedule();
        });
        this.profiles.set(key, profile);
        this.schedule();
        return profile;
      },
      invalidateTestResults: (items?: TestItem | readonly TestItem[]) => this.tree.clear(items),
      dispose: () => this.dispose(),
    };
  }

  private async load(item?: TestItem) {
    if (this.refreshing || this.runs.active) return false;
    const token = new CancellationTokenSource();
    this.refreshing = token;
    this.error = undefined;
    this.schedule();
    try {
      if (item || (!this.resolved && this.resolve) || !this.refresh) {
        if (!item) this.resolved = true;
        await this.resolve?.(item);
      } else await this.refresh(token.token);
      return !token.token.isCancellationRequested;
    } catch {
      if (!token.token.isCancellationRequested) this.error = 'No se pudieron cargar las pruebas.';
      return false;
    } finally {
      if (this.refreshing === token) this.refreshing = undefined;
      token.dispose();
      this.schedule();
    }
  }

  async accept(query: TestRequest) {
    this.check();
    if (query.action === 'cancel') { this.stop(); return true; }
    if (query.action === 'clear') {
      if (this.runs.active) return false;
      this.error = undefined;
      this.runs.clear();
      this.tree.clear();
      return true;
    }
    if (query.action === 'refresh') return this.load();
    if (query.action === 'coverage') return this.runs.coverage.open(query.file);
    const item = 'item' in query && query.item !== undefined ? this.tree.get(query.item) : undefined;
    if ('item' in query && query.item !== undefined && !item) return false;
    if (query.action === 'open') return item && this.tree.location(item);
    if (query.action === 'resolve') return !!item?.canResolveChildren && this.load(item);
    if (!('profile' in query) || this.refreshing || this.runs.active) return false;
    const profile = this.profiles.get(query.profile);
    if (!profile) return false;
    if (query.action === 'configure') {
      if (!profile.configureHandler) return false;
      await profile.configureHandler();
      return true;
    }
    if (query.action !== 'run' || (item && profile.tag && !item.tags.some(tag => tag.id === profile.tag!.id))) return false;
    this.error = undefined;
    return this.runs.start(profile, new TestRunRequest(item ? [item] : undefined, undefined, profile, query.continuous === true));
  }
  private stop() {
    this.refreshing?.cancel();
    this.refreshing?.dispose();
    this.refreshing = undefined;
    this.runs.cancel();
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    clearTimeout(this.timer);
    this.stop();
    this.runs.clear();
    this.profiles.clear();
    this.options.remove();
    this.options.notify({ handle: this.handle, revision: ++this.revision });
  }
}

export class HostTesting {
  private next = 1;
  private controllers = new Map<number, { owner: string; controller: Controller }>();
  private owners = new Set<string>();
  constructor(private ports: FeaturePorts, private trusted: boolean) {}

  api(owner: string) {
    this.owners.add(owner);
    return {
      createTestController: (id: string, label: string) => {
        if (!this.owners.has(owner) || !testText(id) || !testText(label) || this.controllers.size >= testLimits.controllers ||
            [...this.controllers.values()].some(item => item.owner === owner && item.controller.id === id))
          throw new Error('Controlador de pruebas inválido o repetido.');
        const handle = this.next++;
        const controller = new Controller(id, label, handle, {
          trusted: this.trusted, remove: () => this.controllers.delete(handle),
          warn: () => this.ports.warn(owner, 'La extensión publicó datos de prueba inválidos.'),
          notify: payload => {
            if (this.trusted) void this.ports.send(owner, 'tests', payload)
              .catch(() => this.ports.warn(owner, 'No se pudieron enviar los resultados de pruebas.'));
          },
        });
        this.controllers.set(handle, { owner, controller });
        return controller.api();
      },
    };
  }
  accept(owner: string, query: TestRequest) {
    const entry = this.controllers.get(query?.controller);
    return entry?.owner === owner ? asExtension(owner, () => entry.controller.accept(query)) : false;
  }
  release(owner?: string) {
    if (owner) this.owners.delete(owner);
    else this.owners.clear();
    for (const entry of this.controllers.values()) if (!owner || owner === entry.owner) entry.controller.dispose();
  }
}
