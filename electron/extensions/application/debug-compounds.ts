import { debugTaskLimit, type Compound, type DebugChoice } from '../domain/debug';

export type Configuration = { choice: DebugChoice; ticket: number };
/** Every session started by a compound keeps its run, even after the
 * remaining launches have settled. */
export type CompoundRun = {
  key: number; name: string; stopAll: boolean; source: AbortController;
  task?: string; waiting: string[];
};
type Offer = { compound: Compound; members: Configuration[]; missing?: string };
type RunTask = (name: string, signal: AbortSignal) => Promise<boolean>;
type Options = {
  runTask?: RunTask;
  launch(member: Configuration, run: CompoundRun): Promise<boolean>;
  changed(): void;
};

/** Returns false on failure, timeout or cancellation. The reason stays in
 * the task panel, where the output of the task is available. */
export async function runDebugTask(run: RunTask, name: string, source: AbortController) {
  const { signal } = source;
  const aborted = new Promise<false>(resolve => {
    if (signal.aborted) resolve(false);
    signal.addEventListener('abort', () => resolve(false), { once: true });
  });
  const timer = setTimeout(() => source.abort(), debugTaskLimit);
  timer.unref?.();
  try { return await Promise.race([run(name, signal), aborted]) === true && !signal.aborted; }
  catch { return false; }
  finally { clearTimeout(timer); }
}

export class DebugCompounds {
  private offers = new Map<number, Offer>();
  private live = new Map<number, CompoundRun>();
  constructor(private options: Options) {}

  reset() {
    for (const run of this.live.values()) run.source.abort();
    this.live.clear();
    this.offers.clear();
  }

  /** Names refer to the project file, as they do in VS Code. A provider may
   * offer the same name, but it is not what the compound describes. */
  offer(compounds: Compound[], choices: Iterable<Configuration>, next: () => number) {
    this.offers.clear();
    const project = [...choices].filter(item => item.choice.from === 'project');
    return compounds.map(compound => {
      const found = compound.members.map(name => project.find(item => item.choice.name === name));
      const members = found.filter(item => item !== undefined);
      const key = next();
      this.offers.set(key, { compound, members, missing: compound.members.find((_, index) => !found[index]) });
      return { key, name: compound.name, owner: '', type: '', from: 'compound', members: compound.members } as DebugChoice;
    });
  }
  has(key: number) { return this.offers.has(key); }

  get preparing() {
    for (const { key, name, task } of this.live.values()) if (task) return { key, name, task };
  }
  cancel(key: number) {
    const run = this.live.get(key);
    if (!run?.task) return false;
    run.source.abort();
    return true;
  }

  /** A reservation consumes one of the launches the window asked for, so an
   * extension cannot add sessions of its own to a compound. */
  claim(key: number, owner: string) {
    const run = this.live.get(key);
    const index = run?.waiting.indexOf(owner) ?? -1;
    if (!run || index < 0 || run.source.signal.aborted) return;
    run.waiting.splice(index, 1);
    return run;
  }

  /** Resolves to the message to display, or undefined on success. */
  async start(key: number, free: number): Promise<string | undefined> {
    const offer = this.offers.get(key)!;
    const { compound: { name, before, stopAll }, members, missing } = offer;
    const label = '«' + name + '»';
    if (missing) return label + ' incluye «' + missing + '», que no está disponible en este proyecto.';
    if (members.length > free) return 'Detén alguna sesión para iniciar ' + label + '. Necesita ' + members.length + '.';
    if (before && !this.options.runTask) return 'No se pueden ejecutar las tareas de la configuración.';
    if (this.live.has(key)) return label + ' ya se está iniciando.';
    const run: CompoundRun = { key, name, stopAll, source: new AbortController(), waiting: members.map(item => item.choice.owner) };
    this.live.set(key, run);
    try {
      if (before) {
        run.task = before;
        this.options.changed();
        const ready = await runDebugTask(this.options.runTask!, before, run.source);
        run.task = undefined;
        if (this.live.get(key) !== run) return;
        this.options.changed();
        if (!ready) return 'No se completó la tarea previa «' + before + '».';
      }
      const results = await Promise.all(members.map(item => this.options.launch(item, run).catch(() => false)));
      if (run.source.signal.aborted) return;
      const failed = members.filter((_, index) => !results[index]).map(item => '«' + item.choice.name + '»');
      if (failed.length) return 'No se pudo iniciar ' + failed.join(', ') + '.';
    } finally { if (this.live.get(key) === run) this.live.delete(key); }
  }
}
