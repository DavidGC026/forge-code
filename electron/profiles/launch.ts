import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Profile } from './protocol';

type Options = { executable: string; packaged: boolean; application: string; root: string;
  disabled: boolean; platform: string; environment: NodeJS.ProcessEnv };

/** No workspace, incoming links, debugger switches or arbitrary current
 * arguments are forwarded into another profile. */
export function launchOptions(profile: Profile, options: Options) {
  const env = { ...options.environment };
  let executable = options.executable;
  if (options.packaged && options.platform === 'linux' && env.APPIMAGE && env.APPDIR &&
      path.isAbsolute(env.APPIMAGE) && path.isAbsolute(env.APPDIR) &&
      executable.startsWith(path.resolve(env.APPDIR) + path.sep) && fs.existsSync(env.APPIMAGE)) {
    executable = env.APPIMAGE;
    for (const key of ['APPIMAGE', 'APPDIR', 'ARGV0', 'OWD']) delete env[key];
  }
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_NO_ASAR;
  const args = options.packaged ? [] : [options.application];
  args.push('--user-data-dir=' + options.root, '--focus-profile');
  if (profile.id !== 'default') args.push('--profile=' + profile.name);
  if (options.disabled) args.push('--disable-extensions');
  return { executable, args, env };
}

export async function launchProfile(profile: Profile, options: Options) {
  const { executable, args, env } = launchOptions(profile, options);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(executable, args, { env, detached: true, stdio: 'ignore', shell: false });
    child.once('error', () => reject(new Error('No se pudo abrir otra instancia de Forge.')));
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}
