import { bookLimits } from '../../domain/notebook-data';
import { viewType } from '../../domain/webviews';
import type { SecretRepository } from '../extension-secrets';

type Entry = { file: string; type: string };
type Group = { entries: Map<string, string>; writable: boolean };

/** Only file references survive an app restart. Session edits and byte
 * comparisons live in main and are never written to this store. */
export class NotebookHistory {
  private groups = new Map<string, Group>();
  constructor(private store?: SecretRepository) {}

  bind(workspace: string, owner: string, dir: string) {
    const scope = JSON.stringify(['notebooks', workspace, owner, dir]);
    let known = this.groups.get(scope);
    if (!known) {
      known = { entries: new Map(), writable: !!this.store };
      try {
        for (const [file, type] of this.store?.read(scope) ?? []) {
          if (file && file.length <= 4096 && viewType(type)) known.entries.set(file, type);
          if (known.entries.size >= bookLimits.documents) break;
        }
      } catch { known.writable = false; }
      this.groups.set(scope, known);
      if (this.groups.size > 128) this.groups.delete(this.groups.keys().next().value!);
    }
    const group = known;
    return {
      all: (): Entry[] => [...group.entries].map(([file, type]) => ({ file, type })),
      change: (file: string, type?: string) => {
        if (group.entries.get(file) === type) return;
        group.entries.delete(file);
        if (type) group.entries.set(file, type);
        if (group.entries.size > bookLimits.documents) group.entries.delete(group.entries.keys().next().value!);
        if (!group.writable) return;
        try { this.store?.write(scope, group.entries); } catch { group.writable = false; }
      },
    };
  }
}
