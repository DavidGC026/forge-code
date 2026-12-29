import * as fs from 'node:fs';
import path from 'node:path';
import { parseJsonc } from '../extensions/infrastructure/jsonc';

/** Read locally and only on first access. No package contents travel with
 * the handshake. Missing manifests still get basic descriptor metadata. */
export function readPackage(directory: string) {
  const file = path.join(directory, 'package.json');
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 4 * 1024 * 1024) return;
    return parseJsonc(fs.readFileSync(file, 'utf8'));
  } catch { return undefined; }
}
