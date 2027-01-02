import { TerminalEnvironment } from '../application/terminal-environment';
import { NotebookBridge } from './notebooks';
import type { NotebookOwner } from '../application/notebooks/service';
import path from 'node:path';
import { ProfileBreakpoints } from '../infrastructure/profile-breakpoints';
import { app, BrowserWindow, shell, webContents } from 'electron';
import { WebviewBridge } from './webviews/bridge';
import type { WebOwner } from '../application/webview-service';
import type { WebUpdate } from '../domain/webviews';
import { AuthenticationService, type AuthOwner } from '../application/authentication-service';
import type { AuthChoice, AuthRegistration, ManageAuth } from '../domain/authentication';
import { DebugService, type DebugOwner } from '../application/debug-service';
import type { DebugRequest, DebugUpdate } from '../domain/debug';
import { TestService } from '../application/test-service';
import type { TestRequest, TestUpdate } from '../domain/testing';
import { TaskProblems } from '../application/task-problems';
import { OutputParser } from '../infrastructure/parse-task-output';
import type { DiagnosticGroup } from '../domain/diagnostics';
import { ProjectTerminal } from '../application/project-terminal';
import { projectTaskOwner } from '../domain/project-tasks';
import { projectLaunch } from '../infrastructure/project-task-launch';
import { projectTaskFile } from '../infrastructure/project-task-file';
import { projectCompounds } from '../infrastructure/project-compounds';
import { TaskService, type TaskOwner } from '../application/task-service';
import type { TaskRequest, TaskUpdate } from '../domain/tasks';
import { ExtensionTerminals } from '../application/extension-terminals';
import type { TerminalBridge } from '../../terminal/ipc';
import { startProcess } from '../../terminal/process';
import type { TerminalAction } from '../domain/terminals';
import { Consent } from './consent';
import { UriService, type UriOwner } from '../application/uri-service';
import type { UriRegistration } from '../domain/extension-uri';
import { ScmService, type ScmContribution } from '../application/scm-service';
import type { ExtensionHost } from '../application/ports/extension-host';
import type { ExtensionFileSystem, ExtensionFileSystemPort } from '../application/extension-file-system';
import type { ScmRequest, ScmUpdate } from '../domain/scm';
import { publishSnapshot } from './snapshot';

type FeatureOwner = ScmContribution & UriOwner & AuthOwner & TaskOwner & DebugOwner & WebOwner & NotebookOwner;

type Options = {
  showEditor(client: number, file: string): Promise<boolean>;
  webviewStorage?: import('../application/extension-secrets').SecretRepository;
  host: ExtensionHost;
  taskDiagnostics(groups: DiagnosticGroup[]): void;
  trusted(): boolean;
  workspace(): string | null;
  activeFile(): string | null;
  allowProjectTasks(): boolean;
  activate(owner: string, reason: string): Promise<void>;
  access: ExtensionFileSystem;
  fs: ExtensionFileSystemPort;
};

const profileBreakpoints = new ProfileBreakpoints(() => path.join(app.getPath('userData'), 'debug-breakpoints.json'));

function control<T>(web: Electron.WebContents, channel: string, handler: (query: T) => unknown) {
  web.ipc.handle(channel + ':request', ({ sender, senderFrame }, query: T) => {
    if (!BrowserWindow.fromWebContents(sender) || senderFrame !== sender.mainFrame) return false;
    return handler(query);
  });
}

/** Desktop integrations share the host generation and the window boundary. */
export class DesktopFeatures {
  private readonly consent = new Consent();
  readonly links: UriService;
  private webviews: WebviewBridge;
  private notebooks: NotebookBridge;
  private debug: DebugService;
  private debugFeed = publishSnapshot('ext:debug', () => this.debug.snapshot(), 16);
  private tests: TestService;
  private testFeed = publishSnapshot('ext:tests', () => this.tests.snapshot(), 24);
  private projectTerminal = new ProjectTerminal(async (id, request, signal) => this.terminals?.handle(id, request, signal));
  private tasks: TaskService;
  private taskFeed = publishSnapshot('ext:tasks', () => this.tasks.snapshot(), 16);
  private auth: AuthenticationService;
  private authFeed = publishSnapshot('ext:auth', () => this.auth.snapshot(), 20);
  private scm: ScmService;
  private scmFeed = publishSnapshot('ext:scm', () => this.scm.snapshot(), 16);

  readonly environment: TerminalEnvironment;
  private terminals?: ExtensionTerminals;
  constructor(private options: Options) {
    this.environment = new TerminalEnvironment(options.trusted);
    const access = {
      trusted: options.trusted, workspace: options.workspace,
      authorise: (owner: string, target: string) => options.access.authorise(owner, target, 'read'),
      file: async (target: string) => ((await options.fs.stat(target)).type & 1) === 1,
    };
    this.webviews = new WebviewBridge({
      ...access, fs: options.fs, show: options.showEditor, activate: options.activate, repository: options.webviewStorage,
      open: (value, owner) => this.links.open(value, owner),
      approve: (owner, command) => this.consent.approve('¿Ejecutar el comando de la vista?',
        owner + ' solicita ejecutar ' + command + '.', 'Ejecutar'),
      send: (owner, payload) => options.host.request('features.event', { name: 'webviews', payload },
        { extensionId: owner, timeoutMs: 15_000 }),
    });
    this.notebooks = new NotebookBridge({
      fs: options.fs, trusted: options.trusted, workspace: options.workspace, activate: options.activate,
      authorise: (owner, file, mode) => options.access.authorise(owner, file, mode),
      repository: options.webviewStorage, client: () => this.webviews.focused?.()?.id,
      ready: id => {
        const target = webContents.fromId(id);
        if (target && !target.isDestroyed()) return this.webviews.ready.get(target);
      },
      send: (owner, payload) => options.host.request('features.event', { name: 'notebooks', payload },
        { extensionId: owner, timeoutMs: 20_000 }),
    });
    this.debug = new DebugService({
      store: profileBreakpoints,
      runTask: (name, signal) => this.tasks.runNamed(name, signal),
      compounds: projectCompounds,
      ...access, realpath: file => options.fs.realpath(file),
      activate: options.activate, changed: () => this.debugFeed.changed(),
      send: (owner, payload) => options.host.request('features.event', { name: 'debug', payload },
        { extensionId: owner, timeoutMs: payload.action === 'launch' ? 60_000 : 30_000 }),
    });
    this.tests = new TestService({
      ...access, changed: () => this.testFeed.changed(),
      send: (owner, payload) => options.host.request('features.event', { name: 'tests', payload },
        { extensionId: owner, timeoutMs: 30_000 }),
    });
    const parser = new OutputParser();
    this.tasks = new TaskService({
      project: {
        read: projectTaskFile, activeFile: options.activeFile, prepare: projectLaunch,
        launch: (run, launch, signal) => this.projectTerminal.run(run, launch, signal),
      },
      problems: new TaskProblems({
        ...access, publish: options.taskDiagnostics,
        parse: (input, signal) => parser.parse(input, signal),
      }),
      trusted: () => options.trusted() && options.allowProjectTasks(),
      workspace: options.workspace, activate: options.activate,
      changed: () => this.taskFeed.changed(),
      send: (owner, payload) => options.host.request('features.event', { name: 'tasks', payload },
        { extensionId: owner, timeoutMs: 25_000 }),
    });
    this.auth = new AuthenticationService({
      trusted: options.trusted, activate: options.activate, changed: () => this.authFeed.changed(),
      choose: (message, detail, choices) => this.consent.choose(message, detail, choices),
      manage: (owner, payload) => options.host.request('features.event', { name: 'auth', payload },
        { extensionId: owner, timeoutMs: 30_000 }),
    });
    this.links = new UriService({
      trusted: options.trusted, activate: options.activate,
      approve: (message, detail, choice) => this.consent.approve(message, detail, choice),
      open: url => shell.openExternal(url),
      deliver: (owner, payload) => options.host.request('features.event', { name: 'uri', payload },
        { extensionId: owner, timeoutMs: 15_000 }),
    });
    this.scm = new ScmService({
      trusted: options.trusted, fs: options.fs, changed: () => this.scmFeed.changed(),
      authorise: (owner, target) => options.access.authorise(owner, target, 'read'),
      send: (owner, payload) => options.host.request('features.event', { name: 'scm', payload },
        { extensionId: owner, timeoutMs: 15_000 }),
    });
  }

  connectTerminals(bridge: TerminalBridge, focused: () => Electron.WebContents | undefined) {
    this.webviews.focused = focused;
    this.terminals = new ExtensionTerminals({
      monitor: (owner, task, cwd) => this.tasks.monitor(owner, task, cwd),
      hub: bridge.sessions, start: launch => startProcess({ ...launch, extend: this.environment.apply }),
      trusted: this.options.trusted, workspace: this.options.workspace,
      authorise: (owner, target) => this.options.access.authorise(owner, target, 'read'),
      client: () => {
        const client = focused();
        if (client && !client.isDestroyed()) bridge.observe(client);
        return client;
      },
      send: async (owner, payload) => owner === projectTaskOwner
        ? this.projectTerminal.accept(payload)
        : this.options.host.request('features.event', { name: 'terminal', payload },
          { extensionId: owner, timeoutMs: 15_000 }),
    });
    this.terminals.begin([projectTaskOwner]);
    this.tasks.begin([]);
  }

  begin(records: FeatureOwner[], renderers?: NotebookOwner[], desktop = records) {
    this.consent.reset();
    this.environment.begin(desktop.map(owner => owner.id));
    this.webviews.service.begin(desktop);
    this.notebooks.service.begin(records, renderers);
    this.terminals?.begin([projectTaskOwner, ...desktop.map(record => record.id)]);
    this.debug.begin(desktop);
    this.tests.begin(records.map(record => record.id));
    this.tasks.begin(desktop);
    this.auth.begin(records);
    this.links.begin(records);
    this.scm.begin(records);
  }
  releaseIsolated(owner: string) {
    this.links.release(owner);
    this.scm.release(owner);
    this.auth.release(owner);
    this.tests.release(owner);
    this.notebooks.service.release(owner);
  }

  handle(owner: string, method: string, data: unknown) {
    if (method === 'features.notebooks')
      return this.notebooks.service.update(owner, data as import('../domain/notebook-protocol').BookUpdate);
    if (method === 'features.webviews.open')
      return this.webviews.service.openWith(owner, data as import('../domain/custom-editors').OpenWith);
    if (method === 'features.webviews.prepare')
      return this.webviews.service.resolver.prepare(owner, (data as { token: string })?.token);
    if (method === 'features.webviews') return this.webviews.service.update(owner, data as WebUpdate);
    if (method === 'features.debug') return this.debug.update(owner, data as DebugUpdate);
    if (method === 'features.tests') return this.tests.update(owner, data as TestUpdate);
    if (method === 'features.tasks.configured') return this.tasks.configuredFor(owner, data);
    if (method === 'features.tasks') return this.tasks.update(owner, data as TaskUpdate);
    if (method === 'features.environment') return this.environment.update(owner, data);
    if (method === 'features.terminal') return this.terminals?.handle(owner, data as TerminalAction) ?? false;
    if (method === 'features.auth.register') return this.auth.register(owner, data as AuthRegistration);
    if (method === 'features.auth.resolve') return this.auth.resolve(owner, (data as { id: string })?.id);
    if (method === 'features.auth.choose') return this.auth.choose(owner, data as AuthChoice);
    if (method === 'features.uri') return this.links.register(owner, data as UriRegistration);
    if (method === 'features.openExternal') return this.links.open((data as { value?: string })?.value, owner);
    if (method === 'features.scm') return this.scm.update(owner, data as ScmUpdate);
    return false;
  }

  workspaceReady(client: Electron.WebContents, workspace: string | null) {
    this.webviews.observe(client);
    this.notebooks.ready(client, workspace);
    if (!workspace) { this.webviews.ready.delete(client); return; }
    this.webviews.ready.set(client, workspace);
    this.restorePanels(client);
  }

  restorePanels(client = this.webviews.focused?.()) {
    if (!client || client.isDestroyed() || this.options.host.state.status !== 'running' ||
      this.options.host.state.restartsInWindow || this.webviews.ready.get(client) !== this.options.workspace()) return;
    void this.webviews.service.restore(client.id);
    void this.notebooks.service.restore(client.id);
  }

  register(web: Electron.WebContents) {
    this.consent.bind(web);
    this.webviews.register(web);
    this.notebooks.register(web);
    this.debugFeed.register(web);
    web.once('destroyed', this.debug.listen());
    control<DebugRequest>(web, 'ext:debug', query => this.debug.request(query));
    this.testFeed.register(web);
    control<TestRequest>(web, 'ext:tests', query => this.tests.request(query));
    this.taskFeed.register(web);
    control<TaskRequest>(web, 'ext:tasks', query => this.tasks.request(query));
    this.authFeed.register(web);
    control<ManageAuth>(web, 'ext:auth', query => this.auth.manage(query));
    this.scmFeed.register(web);
    control<ScmRequest>(web, 'ext:scm', query => this.scm.request(query));
  }
}
