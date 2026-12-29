import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export function fingerprint(includeTests = true) {
  const hash = createHash('sha256');
  const inputs = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'index.html',
    'tsconfig.electron.json', 'tsconfig.json', 'vite.config.ts', 'postcss.config.js', 'tailwind.config.js'];
  for (const dir of ['scripts', 'electron', 'src', ...(includeTests ? ['tests'] : [])]) {
    for (const name of fs.readdirSync(dir, { recursive: true })) {
      const file = path.join(dir, name);
      if (fs.lstatSync(file).isFile()) inputs.push(file.split(path.sep).join('/'));
    }
  }
  for (const file of inputs.sort()) {
    const data = fs.readFileSync(file);
    hash.update(file + '\0' + data.length + '\0').update(data);
  }
  return hash.digest('hex');
}
