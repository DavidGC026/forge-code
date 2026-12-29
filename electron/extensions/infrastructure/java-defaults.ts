import fs from 'node:fs';
import path from 'node:path';
import type { ConfigurationInspection } from '../application/configuration-service';

const appCds = 'java.jdt.ls.appcds.enabled';
const javaHome = 'java.jdt.ls.java.home';

function findHome(env: NodeJS.ProcessEnv) {
  if (env.JDK_HOME || env.JAVA_HOME) return env.JDK_HOME || env.JAVA_HOME;
  const command = process.platform === 'win32' ? 'java.exe' : 'java';
  for (const dir of (env.PATH ?? '').split(path.delimiter).slice(0, 128)) {
    if (!path.isAbsolute(dir)) continue;
    try {
      const binary = fs.realpathSync(path.join(dir, command));
      if (fs.statSync(binary).isFile()) return path.dirname(path.dirname(binary));
    } catch { /* keep looking */ }
  }
}

function majorVersion(home?: string) {
  if (!home || !path.isAbsolute(home)) return;
  let fd: number | undefined;
  try {
    const file = path.join(home, 'release');
    if (!fs.lstatSync(file).isFile()) return;
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | fs.constants.O_NOFOLLOW);
    if (!fs.fstatSync(fd).isFile()) return;
    const buf = Buffer.alloc(8192);
    const len = fs.readSync(fd, buf, 0, buf.length, 0);
    const version = /^JAVA_VERSION="(\d+)(?:[.+"-])/m.exec(buf.toString('utf8', 0, len));
    if (version) return Number(version[1]);
  } catch { return; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

/** Prerelease builds of redhat.java enable an archive flag that JDK 27
 * rejects before JDT LS can start. Only adjust the manifest default. Never
 * execute a workspace program or write to the user's settings. */
export function javaDefaults(trustedLocal: () => boolean, env = process.env) {
  let cache: { selected: string; major?: number; expires: number } | undefined;
  return (entries: ConfigurationInspection[]) => {
    const isJava = (entry: ConfigurationInspection) => entry.ownerId === 'redhat.java';
    const option = entries.find(entry => isJava(entry) && entry.key === appCds);
    if (!option || option.effectiveSource !== 'default' || option.defaultValue !== 'auto' ||
        !option.enum?.includes('off') || !trustedLocal()) return entries;
    const selected = entries.find(entry => isJava(entry) && entry.key === javaHome)?.effectiveValue;
    const configured = typeof selected === 'string' ? selected.trim() : '';
    if (!cache || cache.selected !== configured || cache.expires < Date.now()) {
      const major = majorVersion(configured || findHome(env));
      cache = { selected: configured, major, expires: Date.now() + 30000 };
    }
    if (cache.major !== 27) return entries;
    return entries.map(entry => entry === option ? { ...entry, defaultValue: 'off', effectiveValue: 'off' } : entry);
  };
}
