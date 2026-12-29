import { validVariables, variableLimits, type VariableEntry } from '../domain/terminal-environment';

/** Changes apply to new local terminals in the originating window only.
 * Never mutate process.env, a live terminal, SSH, or a strict environment. */
export class TerminalEnvironment {
  private readonly changes = new Map<string, VariableEntry[]>();
  constructor(private trusted: () => boolean) {}

  begin(owners: string[]) {
    this.changes.clear();
    for (const id of owners) this.changes.set(id, []);
  }

  update(owner: string, input: unknown) {
    if (!this.trusted() || !this.changes.has(owner) || !validVariables(input)) return false;
    let size = 0;
    for (const [id, entries] of this.changes) {
      for (const [name, value] of id === owner ? input : entries) size += name.length + value.value.length;
    }
    if (size > variableLimits.total) return false;
    this.changes.set(owner, input);
    return true;
  }

  apply = (env: NodeJS.ProcessEnv) => {
    if (!this.trusted()) return;
    for (const entries of this.changes.values()) {
      for (const [key, mutation] of entries) {
        if (!mutation.options.applyAtProcessCreation) continue;
        const prior = env[key] ?? '';
        const value = mutation.type === 1 ? mutation.value :
          mutation.type === 2 ? prior + mutation.value : mutation.value + prior;
        if (value.length <= variableLimits.size) env[key] = value;
      }
    }
  };
}
