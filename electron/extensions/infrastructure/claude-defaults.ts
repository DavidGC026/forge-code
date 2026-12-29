import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ConfigurationInspection } from '../application/configuration-service';

const wrapper = 'forge-claude-wrapper';
const key = 'claudeCode.claudeProcessWrapper';
const vendor = 'anthropic.claude-code';

function executable(file: string) {
  try {
    if (!fs.statSync(file).isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch { return false; }
}

/** Read the ELF identity and machine only. Never launch a binary to probe it. */
function nativeExecutable(file: string, machine: number) {
  if (!executable(file)) return false;
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    if (!fs.fstatSync(fd).isFile()) return false;
    const buf = Buffer.alloc(20);
    return fs.readSync(fd, buf, 0, buf.length, 0) === buf.length &&
      buf.readUInt32BE(0) === 0x7f454c46 && buf[4] === 2 && buf[5] === 1 && buf.readUInt16LE(18) === machine;
  } catch { return false; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

function installed(home: string, machine: number) {
  if (!path.isAbsolute(home)) return false;
  try {
    const root = fs.realpathSync(home);
    const file = path.join(root, '.local', 'bin', 'claude');
    const target = fs.realpathSync(file);
    const versions = path.join(root, '.local', 'share', 'claude', 'versions');
    if (target !== file && path.dirname(target) !== versions) return false;
    const stat = fs.statSync(target);
    if ((stat.mode & 0o022) || stat.uid !== process.getuid?.()) return false;
    return nativeExecutable(target, machine);
  } catch { return false; }
}

function resolveWrapper() {
  const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resources && __dirname.startsWith(path.join(resources, 'app.asar') + path.sep))
    return path.join(resources, wrapper);
  return path.resolve(__dirname, '../../assets', wrapper);
}

interface Options {
  trustedLocal: () => boolean;
  directory: () => string | undefined;
  home?: string;
  launcher?: string;
  arch?: string;
  platform?: string;
}

/** Prefer the original distribution. When its executable is unusable, the
 * official wrapper setting can select the user's existing Linux installation.
 * Nothing is written to the profile, the package or the workspace. */
export function claudeDefaults(options: Options) {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const machine = arch === 'x64' ? 62 : arch === 'arm64' ? 183 : undefined;
  const launcher = options.launcher ?? resolveWrapper();
  const home = options.home ?? os.homedir();
  return (entries: ConfigurationInspection[]) => {
    if (platform !== 'linux' || !machine) return entries;
    const option = entries.find(entry => entry.ownerId === vendor && entry.key === key);
    if (!option || option.type !== 'string' || option.effectiveSource !== 'default' ||
        option.defaultValue || !options.trustedLocal()) return entries;
    const dir = options.directory();
    if (!dir || !path.isAbsolute(dir)) return entries;
    const resources = path.join(dir, 'resources');
    const bundled = [
      path.join(resources, 'native-binaries', 'linux-' + arch, 'claude'),
      path.join(resources, 'native-binary', 'claude'),
    ].find(file => fs.existsSync(file));
    if (bundled ? nativeExecutable(bundled, machine) : fs.existsSync(path.join(resources, 'claude-code', 'cli.js')))
      return entries;
    if (!executable(launcher) || !installed(home, machine)) return entries;
    return entries.map(entry => entry === option ? { ...entry, defaultValue: launcher, effectiveValue: launcher } : entry);
  };
}
