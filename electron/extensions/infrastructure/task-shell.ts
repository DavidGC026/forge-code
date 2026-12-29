import path from 'path';
import { ShellQuoting, type Argument } from '../domain/tasks';

function quote(argument: Argument, shell: 'sh' | 'powershell' | 'cmd') {
  const text = typeof argument === 'string' ? argument : argument.value;
  const quoting = typeof argument === 'string' ? ShellQuoting.Strong : argument.quoting;
  if (shell === 'powershell') return "'" + text.replace(/'/g, "''") + "'";
  if (shell === 'cmd') {
    if (/["%\r\n!]/.test(text)) throw new Error('Argumento incompatible con cmd. Usa ProcessExecution.');
    return '"' + text + '"';
  }
  if (quoting === ShellQuoting.Escape && text && !/[\r\n]/.test(text))
    return text.replace(/[^a-zA-Z0-9_@%+=:,./-]/g, char => '\\' + char);
  if (quoting === ShellQuoting.Weak)
    return '"' + text.replace(/["\\]/g, char => '\\' + char) + '"';
  return "'" + text.replace(/'/g, "'\\''") + "'";
}

export function shellInvocation(execution: {
  commandLine?: string; command: Argument; args: Argument[]; executable?: string; shellArgs?: string[];
}) {
  const shellPath = execution.executable || (process.platform === 'win32' ? 'powershell.exe' : '/bin/sh');
  const kind = /^(pwsh|powershell)(\.exe)?$/i.test(path.basename(shellPath)) ? 'powershell'
    : /^cmd(\.exe)?$/i.test(path.basename(shellPath)) ? 'cmd' : 'sh';
  const args = execution.shellArgs ?? (kind === 'powershell' ? ['-NoProfile', '-Command']
    : kind === 'cmd' ? ['/d', '/s', '/c'] : ['-c']);
  const command = execution.commandLine !== undefined ? execution.commandLine
    : (kind === 'powershell' ? '& ' : '') + [execution.command, ...execution.args].map(arg => quote(arg, kind)).join(' ');
  return { shellPath, shellArgs: [...args, command] };
}
