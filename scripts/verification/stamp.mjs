import fs from 'node:fs';
import { fingerprint } from './fingerprint.mjs';

fs.writeFileSync('dist-electron/forge-build.json', JSON.stringify({ source: fingerprint(false) }) + '\n');
