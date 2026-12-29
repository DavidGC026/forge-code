import path from 'node:path';
import { inside } from './execution-target';
import type { ExtensionFileSystemPort } from './extension-file-system';

type Ports = {
  workspace(): string | null;
  trusted(): boolean;
  authorise(owner: string, file: string): Promise<string>;
  fs: Pick<ExtensionFileSystemPort, 'stat' | 'readFile'>;
};

/** A provider may preview a binary file, but the host must not turn it
 * into an editable UTF-8 buffer by accident. Recheck before every open. */
export async function editorFile(ports: Ports, owner: string, file: string, text: boolean) {
  const root = ports.workspace();
  if (!root || !ports.trusted() || !file || !path.isAbsolute(file) || !inside(root, file)) return false;
  try {
    const [base, target] = await Promise.all([ports.authorise(owner, root), ports.authorise(owner, file)]);
    if (!inside(base, target)) return false;
    const stat = await ports.fs.stat(target);
    const maxBytes = text ? 8 * 1024 * 1024 : 64 * 1024 * 1024;
    if (stat.type !== 1 || !Number.isSafeInteger(stat.size) || stat.size < 0 || stat.size > maxBytes) return false;
    if (text) {
      const bytes = await ports.fs.readFile(target);
      if (bytes.byteLength > maxBytes || bytes.includes(0)) return false;
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    }
    return ports.trusted() && ports.workspace() === root;
  } catch { return false; }
}
