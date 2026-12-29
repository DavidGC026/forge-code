import { basename } from 'node:path';
import { extensions } from 'vscode';
import { first, shared, plus } from './helpers/index.mjs';

const ready = await first;

export async function activate(context) {
  const { fileURLToPath } = await import('node:url');
  const name = basename(fileURLToPath(import.meta.url));
  const entry = extensions.getExtension(context.extension.id);
  const { read } = await import('./helpers/state.js');
  const previous = read();
  plus();
  return { check: () => entry.isActive && name === 'extension.js' && entry.packageJSON.type === 'module' &&
    ready === extensions && previous === 6 && shared === 7 && read() === shared };
}
