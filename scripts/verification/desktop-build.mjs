import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

/** Compare a build selected for desktop tests with the source being
 * reported. Read just the build marker when testing a Linux AppImage. */
export function desktopBuild(executable) {
  const binary = path.resolve(executable ?? 'release/linux-unpacked/forge-code');
  const marker = 'resources/forge-build.json';
  if (!binary.endsWith('.AppImage')) {
    const file = path.join(path.dirname(binary), marker);
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).source : undefined;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-image-'));
  try {
    const env = { ...process.env };
    delete env.APPIMAGE_EXTRACT_AND_RUN;
    execFileSync(binary, ['--appimage-extract', marker], { env, cwd: dir, timeout: 30000 });
    return JSON.parse(fs.readFileSync(path.join(dir, 'squashfs-root', marker), 'utf8')).source;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
