import {
  cut, SCM_LIMITS, type HostScmRequest, type ScmData, type ScmFile, type ScmGroup, type ScmInput, type ScmUpdate,
} from '../extensions/domain/scm';
import { asExtension } from './owner';
import type { FeaturePorts } from './feature-ports';
import { CancellationTokenSource, Uri, type CancellationToken } from './vscode-api/primitives';
import { resourcePath } from './vscode-api/resource-uri';

type Command = { command: string; title: string; arguments?: unknown[] };
type Icon = { id?: string } | string | Uri;
type Resource = {
  resourceUri: Uri; command?: Command; contextValue?: string;
  decorations?: { strikeThrough?: boolean; faded?: boolean; tooltip?: string; iconPath?: Icon;
    light?: { iconPath?: Icon }; dark?: { iconPath?: Icon } };
};
type Group = { id: string; label: string; resourceStates: Resource[]; hideWhenEmpty?: boolean; dispose(): void };
type QuickDiff = { provideOriginalResource?(uri: Uri, token: CancellationToken): Uri | null | undefined |
  PromiseLike<Uri | null | undefined> };

function describe(file: Resource, root: string): ScmFile {
  const path = file.resourceUri.path;
  const relative = root && path.startsWith(root) ? path.slice(root.length) : path;
  const parts = relative.split('/');
  const label = parts.pop() || path;
  const decor = file.decorations;
  const icon = decor?.iconPath ?? decor?.dark?.iconPath ?? decor?.light?.iconPath;
  return {
    label: cut(label), directory: cut(parts.join('/'), 512), context: cut(file.contextValue),
    tooltip: cut(decor?.tooltip, 512), icon: typeof icon === 'object' && icon && 'id' in icon ? cut(icon.id) : '',
    command: !!file.command, faded: !!decor?.faded, strike: !!decor?.strikeThrough,
  };
}

class Source {
  readonly groups = new Set<Group>();
  private pending = false;
  private closed = false;
  private revision = 0;
  private displayed: { group: Group; files: Resource[] }[] = [];
  private tokens = new Set<CancellationTokenSource>();
  private draft: ScmInput = { value: '', enabled: true, visible: true, placeholder: '', stamp: 1 };
  private template = '';
  private count?: number;
  private diff?: QuickDiff;
  private accept?: Command;
  private buttons: Command[] = [];
  readonly api;

  constructor(readonly owner: string, readonly provider: number, id: string, label: string,
    rootUri: Uri | undefined, private ports: FeaturePorts, private remove: () => void) {
    const source = this;
    this.api = {
      id, label, rootUri,
      inputBox: {
        get value() { return source.draft.value; },
        set value(value: string) { source.draft.value = cut(value, SCM_LIMITS.input); source.draft.stamp++; source.schedule(); },
        get placeholder() { return source.draft.placeholder; },
        set placeholder(value: string) { source.draft.placeholder = cut(value); source.schedule(); },
        get visible() { return source.draft.visible; },
        set visible(value: boolean) { source.draft.visible = !!value; source.schedule(); },
        get enabled() { return source.draft.enabled; },
        set enabled(value: boolean) { source.draft.enabled = !!value; source.schedule(); },
      },
      get count() { return source.count; },
      set count(value) { source.count = value; source.schedule(); },
      get quickDiffProvider() { return source.diff; },
      set quickDiffProvider(value) { source.diff = value; source.schedule(); },
      get commitTemplate() { return source.template; },
      set commitTemplate(value) {
        const replace = !source.draft.value || source.draft.value === source.template;
        source.template = cut(value, SCM_LIMITS.input);
        if (replace) source.api.inputBox.value = source.template;
      },
      get acceptInputCommand() { return source.accept; },
      set acceptInputCommand(value) { source.accept = value; source.schedule(); },
      get statusBarCommands() { return source.buttons; },
      set statusBarCommands(value) { source.buttons = value?.slice(0, SCM_LIMITS.buttons) ?? []; source.schedule(); },
      createResourceGroup: (key: string, name: string) => this.createGroup(key, name),
      dispose: () => this.dispose(),
    };
    this.schedule();
  }

  private createGroup(id: string, name: string) {
    if (this.closed || !cut(id) || !cut(name) || this.groups.size >= SCM_LIMITS.groups ||
        [...this.groups].some(group => group.id === id)) throw new Error('Grupo de cambios inválido o duplicado.');
    const source = this;
    let files: Resource[] = [];
    let hide = false;
    const group: Group = {
      id, get label() { return name; },
      set label(text) { name = text || id; source.schedule(); },
      get resourceStates() { return files.slice(); },
      set resourceStates(states) {
        if (!Array.isArray(states) || states.some(file => !file?.resourceUri?.path)) throw new TypeError('Recurso inválido.');
        files = states.slice(); source.schedule();
      },
      get hideWhenEmpty() { return hide; },
      set hideWhenEmpty(value) { hide = !!value; source.schedule(); },
      dispose() { if (source.groups.delete(group)) { files = []; source.schedule(); } },
    };
    this.groups.add(group);
    this.schedule();
    return group;
  }

  private send(data?: ScmData) {
    const update: ScmUpdate = { provider: this.provider, data };
    void this.ports.send(this.owner, 'scm', update).catch(() => {
      if (!this.closed) this.ports.warn(this.owner, 'No se pudo mostrar el proveedor de cambios.');
    });
  }

  private schedule() {
    if (this.pending || this.closed) return;
    this.pending = true;
    this.revision++;
    queueMicrotask(() => {
      this.pending = false;
      if (this.closed) return;
      const root = this.api.rootUri?.path.replace(/\/?$/, '/') ?? '';
      let remaining: number = SCM_LIMITS.files;
      let limited = false;
      const groups: ScmGroup[] = [];
      this.displayed = [];
      for (const group of this.groups) {
        const states = group.resourceStates;
        if (group.hideWhenEmpty && !states.length) continue;
        const files = states.slice(0, remaining);
        if (files.length < states.length) limited = true;
        remaining -= files.length;
        this.displayed.push({ group, files });
        groups.push({ id: group.id, label: group.label, files: files.map(file => describe(file, root)) });
      }
      this.send({
        id: this.api.id, label: this.api.label, root: root.split('/').at(-2), groups, limited,
        revision: this.revision, input: { ...this.draft }, count: this.count, diff: !!this.diff?.provideOriginalResource,
        accept: this.accept?.title || (this.accept ? 'Aceptar' : undefined),
        buttons: this.buttons.map(item => cut(item?.title)),
      });
    });
  }

  private async run(command: Command) {
    if (!command?.command || !this.ports.owns(this.owner, command.command)) return false;
    await this.ports.execute(command.command, command.arguments ?? []);
    return true;
  }

  async handle(event: HostScmRequest) {
    if (this.closed || (event.action !== 'edit' && event.revision !== this.revision)) return false;
    if (event.action === 'edit' || event.action === 'accept') {
      if (!this.draft.visible || !this.draft.enabled || this.draft.stamp !== event.stamp) return false;
      this.draft.value = cut(event.value, SCM_LIMITS.input);
      return event.action === 'edit' ? true : this.accept ? this.run(this.accept) : false;
    }
    if (event.action === 'button') return this.run(this.buttons[event.index]);
    const entry = event.group === undefined ? undefined : this.displayed[event.group];
    const file = event.file === undefined ? undefined : entry?.files[event.file];
    if (event.action === 'menu') {
      const target = event.file !== undefined ? file : event.group !== undefined ? entry?.group : this.api;
      if (!target || !this.ports.owns(this.owner, event.command)) return false;
      await this.ports.execute(event.command, [target]);
      return true;
    }
    if (!file) return false;
    if (event.action === 'open' && file.command) return this.run(file.command);
    const path = resourcePath(file.resourceUri);
    if (event.action === 'open') return { path };
    if (!this.diff?.provideOriginalResource || this.tokens.size >= 8) return false;
    const cancel = new CancellationTokenSource();
    this.tokens.add(cancel);
    const timer = setTimeout(() => cancel.cancel(), 12_000);
    try {
      const uri = await this.diff.provideOriginalResource(file.resourceUri, cancel.token);
      return uri && !cancel.token.isCancellationRequested && event.revision === this.revision
        ? { path, original: resourcePath(uri) } : false;
    } finally { clearTimeout(timer); this.tokens.delete(cancel); cancel.dispose(); }
  }

  dispose() {
    if (this.closed) return;
    this.closed = true;
    for (const token of this.tokens) token.cancel();
    this.groups.clear();
    this.displayed = [];
    this.remove();
    this.send();
  }
}

export class HostScm {
  private next = 1;
  private sources = new Map<number, Source>();
  constructor(private ports: FeaturePorts) {}

  api(owner: string) {
    const mine = () => [...this.sources.values()].filter(source => source.owner === owner);
    return {
      get inputBox() { return mine()[0]?.api.inputBox; },
      createSourceControl: (id: string, label: string, rootUri?: Uri) => {
        if (!cut(id) || !cut(label) || (rootUri && !(rootUri instanceof Uri)) || mine().length >= SCM_LIMITS.sources)
          throw new TypeError('Proveedor de cambios inválido o sin espacio.');
        const key = this.next++;
        const source = new Source(owner, key, id, label, rootUri, this.ports, () => this.sources.delete(key));
        this.sources.set(key, source);
        return source.api;
      },
    };
  }

  accept(owner: string, event: HostScmRequest) {
    const source = this.sources.get(event?.provider);
    if (!source || source.owner !== owner) return false;
    return asExtension(owner, () => source.handle(event));
  }

  release(owner?: string) {
    for (const source of this.sources.values()) if (!owner || source.owner === owner) source.dispose();
  }
}
