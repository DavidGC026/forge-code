import { randomBytes } from 'node:crypto';
import { viewLimits, viewTitle, viewToken, viewType, webJSON } from '../domain/webviews';
import type { SecretRepository } from './extension-secrets';

type Owner = { customEditors?: readonly { viewType: string }[]; id: string; dir: string; activationEvents?: readonly string[] };
export type Recovery = {
  id: string; role: 'panel' | 'sidebar' | 'custom'; file?: string; type: string; title: string; state?: string;
};
type Group = { scope: string; entries: Map<string, Recovery>; dirty: boolean; writable: boolean };
export type SavedPanel = {
  id: string;
  save(title: string, state?: string): void;
  forget(): void;
};

function decode(id: string, text: string): Recovery | undefined {
  if (!viewToken(id) || typeof text !== 'string' || text.length > viewLimits.state * 2 + 4096) return;
  try {
    const raw = JSON.parse(text);
    if (!viewType(raw?.type) || !viewTitle(raw.title) ||
      (raw.role !== 'panel' && raw.role !== 'sidebar' && raw.role !== 'custom') ||
      (raw.role === 'custom' && (typeof raw.file !== 'string' || !raw.file || raw.file.length > 4096 || raw.file.includes('\0'))) ||
      (raw.state !== undefined && !webJSON(raw.state, viewLimits.state))) return;
    return { id, ...(raw.role === 'custom' && { file: raw.file }), type: raw.type, title: viewTitle(raw.title), state: raw.state, role: raw.role };
  } catch { return; }
}

export function canRestore(record: Owner, type: string) {
  return record.activationEvents?.includes('onWebviewPanel:' + type) === true;
}

/** Persist JSON state only. A fresh provider supplies all HTML, script
 * permissions and resource roots after each restart. Never fall back to
 * plaintext when the platform keyring is absent or locked. */
export class WebviewHistory {
  private groups = new Map<string, Group>();
  private timer?: NodeJS.Timeout;
  constructor(private repository?: SecretRepository) {}

  private load(workspace: string, owner: Owner) {
    const scope = JSON.stringify([workspace, owner.id, owner.dir]);
    const cached = this.groups.get(scope);
    if (cached) return cached;
    const group: Group = { scope, entries: new Map(), dirty: false, writable: !!this.repository };
    try {
      if (this.repository) {
        for (const [id, text] of this.repository.read(scope)) {
          const record = decode(id, text);
          if (record) group.entries.set(id, record);
          if (group.entries.size >= viewLimits.perOwner * 2) break;
        }
      }
    } catch { group.writable = false; }
    this.groups.set(scope, group);
    return group;
  }

  panels(workspace: string, owner: Owner) {
    if (!owner.customEditors?.length && !owner.activationEvents?.some(event => event.startsWith('onWebviewPanel:'))) return [];
    return [...this.load(workspace, owner).entries.values()].filter(entry =>
      entry.role === 'custom' ? owner.customEditors?.some(editor => editor.viewType === entry.type) :
        entry.role === 'panel' && canRestore(owner, entry.type)).slice(-viewLimits.perOwner);
  }

  sidebar(workspace: string, owner: Owner, type: string) {
    return [...this.load(workspace, owner).entries.values()].find(entry => entry.role === 'sidebar' && entry.type === type);
  }

  bind(workspace: string, owner: Owner, role: Recovery['role'], type: string, slot?: string, file?: string): SavedPanel | undefined {
    if (role === 'panel' && !canRestore(owner, type)) return;
    if (role === 'custom' && (!file || !owner.customEditors?.some(item => item.viewType === type))) return;
    const group = this.load(workspace, owner);
    const id = slot ?? randomBytes(16).toString('hex');
    return {
      id,
      save: (title, state) => {
        if (state !== undefined && !webJSON(state, viewLimits.state)) return;
        const current = group.entries.get(id);
        if (current && current.title === title && current.state === state) return;
        group.entries.delete(id);
        group.entries.set(id, { id, type, title, state, role, ...(role === 'custom' && { file }) });
        while (group.entries.size > viewLimits.perOwner * 2) group.entries.delete(group.entries.keys().next().value!);
        this.schedule(group);
      },
      forget: () => { if (group.entries.delete(id)) this.schedule(group); },
    };
  }

  private schedule(group: Group) {
    group.dirty = true;
    if (!this.timer) this.timer = setTimeout(() => this.flush(), 200);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    for (const group of this.groups.values()) {
      if (!group.dirty || !group.writable || !this.repository) continue;
      const encoded = new Map<string, string>();
      let bytes = 0;
      for (const [id, entry] of [...group.entries].reverse()) {
        const text = JSON.stringify(entry);
        const size = Buffer.byteLength(JSON.stringify([id, text])) + 1;
        if (bytes + size > 900 * 1024) continue;
        bytes += size;
        encoded.set(id, text);
      }
      try {
        this.repository.write(group.scope, new Map([...encoded].reverse()));
        group.dirty = false;
      } catch { group.writable = false; }
    }
  }

  end() {
    this.flush();
    // Bound the in-memory fallback when visiting several projects.
    for (const [key, group] of this.groups) {
      if (!group.entries.size || this.groups.size > 32) this.groups.delete(key);
    }
  }
}
