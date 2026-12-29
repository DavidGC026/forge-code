import { basename } from 'node:path';
import { extensions } from 'vscode';

export async function activate(context) {
  const { fileURLToPath } = await import('node:url');
  const name = basename(fileURLToPath(import.meta.url));
  const entry = extensions.getExtension(context.extension.id);
  return { check: () => entry.isActive && name === 'extension.js' && entry.packageJSON.type === 'module' };
}
