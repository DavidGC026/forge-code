import { spawn } from 'child_process';
import os from 'os';
import type { IPty } from 'node-pty';

export type TerminalProcess = Pick<IPty, 'pid' | 'resize' | 'kill'> & {
  write(text: string): void;
  onData(callback: (text: string) => void): unknown;
  onExit(callback: (result: { exitCode: number }) => void): unknown;
};
export type Launch = {
  executable?: string; args?: string[]; cwd?: string; cols?: number; rows?: number;
  env?: Record<string, string | null | undefined>; strictEnv?: boolean;
  extend?: (env: NodeJS.ProcessEnv) => void;
};

let native: typeof import('node-pty') | undefined;
try { native = require('node-pty'); }
catch { console.warn('[forge] Terminal básica. El módulo PTY no está disponible.'); }

export function terminalEnvironment(options: Launch) {
  const env: NodeJS.ProcessEnv = options.strictEnv ? {} : { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' };
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (value === null) delete env[key];
    else if (value !== undefined) env[key] = value;
  }
  if (!options.strictEnv) options.extend?.(env);
  return env;
}

export function startProcess(options: Launch, useNative = !!native): TerminalProcess {
  const shell = options.executable || (process.platform === 'win32'
    ? process.env.COMSPEC || 'powershell.exe' : process.env.SHELL || '/bin/bash');
  const cwd = options.cwd || os.homedir();
  const args = options.args ?? [];
  const env = terminalEnvironment(options);
  if (native && useNative) {
    return native.spawn(shell, args, {
      name: 'xterm-color', cols: options.cols || 80, rows: options.rows || 24, cwd, env,
    });
  }

  // A pipe-based process is the fallback when the native module could not
  // load. Use close (after stdio drains) to avoid losing final output.
  const child = spawn(shell, args, { cwd, env });
  const data = new Set<(chunk: string) => void>();
  const exits = new Set<(event: { exitCode: number }) => void>();
  let failed = false;
  const write = (text: string) => data.forEach(listener => listener(text));
  child.stdout.setEncoding('utf8').on('data', write);
  child.stderr.setEncoding('utf8').on('data', write);
  child.stdin.on('error', () => undefined);
  child.on('error', () => { failed = true; write('\r\nNo se pudo iniciar el proceso.\r\n'); });
  child.on('close', code => {
    exits.forEach(listener => listener({ exitCode: failed ? 127 : code ?? 1 }));
    data.clear(); exits.clear();
  });
  return {
    pid: child.pid ?? 0,
    onData: listener => data.add(listener),
    onExit: listener => exits.add(listener),
    write: text => { if (!child.stdin.destroyed) child.stdin.write(text); },
    resize: () => undefined,
    kill: () => { child.kill(); },
  };
}
