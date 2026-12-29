import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { frame, Frames, serverVersion } from '../../../../ssh-host/wire';
import { isRpcEnvelope, RpcError, type RpcEnvelope } from '../../../domain/rpc-protocol';
import { sshTarget } from '../../../domain/ssh-workspace';
import type { HostProcessHandle, HostProcessLauncher } from '../utility-process-host';
import type { Transfer } from './package';

export type SshLaunch = {
  target: string;
  /** Recheck trust and version after async reads and before each transfer. */
  authorized(): boolean;
  read(): Promise<Transfer>;
  executable?: string;
};

// Only the size of Forge's own runtime enters the command. Never interpolate
// the workspace, extension, credentials or user-supplied file names.
export function serverCommand(length: number) {
  if (!Number.isSafeInteger(length) || length < 1 || length > 4 * 1024 * 1024)
    throw new Error('Tamaño de servidor SSH incorrecto.');
  const script = [
    'umask 077',
    'command -v node >/dev/null || exit 72',
    'd=$(mktemp -d /tmp/forge-code-host.XXXXXXXXXXXX) || exit 71',
    'trap \'rm -rf -- "$d"\' EXIT',
    'trap \'exit 1\' HUP INT TERM',
    'head -c ' + length + ' > "$d/runtime.cjs" || exit 73',
    '[ "$(wc -c < "$d/runtime.cjs")" -eq ' + length + ' ] || exit 73',
    'node "$d/runtime.cjs"',
  ].join('; ');
  return "sh -c '" + script.replace(/'/g, "'\\''") + "'";
}

function start(options: SshLaunch): HostProcessHandle {
  const incoming = new Set<(message: unknown) => void>();
  const exits = new Set<(code: number | null) => void>();
  let child: ChildProcessWithoutNullStreams | undefined;
  let handshake: RpcEnvelope | undefined;
  let phase: 'starting' | 'upload' | 'install' | 'running' | 'closed' = 'starting';
  const live = () => phase !== 'closed' && options.authorized();
  function close() {
    if (phase === 'closed') return;
    phase = 'closed';
    handshake = undefined;
    incoming.clear();
    exits.clear();
    if (!child) return;
    child.stdin.end();
    const process = child;
    if (process.exitCode !== null || process.signalCode) return;
    const timer = setTimeout(() => process.kill('SIGTERM'), 1800);
    timer.unref();
    process.once('close', () => clearTimeout(timer));
  }
  function fail(message: string, code: number | null = 1) {
    if (phase === 'closed') return;
    if (handshake) {
      const failure = new RpcError('HOST_UNAVAILABLE', message);
      for (const listener of incoming) listener({ ...handshake, kind: 'error', payload: failure.toPayload() });
    } else {
      for (const listener of exits) listener(code);
    }
    close();
  }
  const disconnected = () => fail('Se interrumpió la conexión con el host de extensiones SSH.');

  function write(bytes: Buffer, control = false) {
    if (!child || phase === 'closed' || (!control && !live()) || !child.stdin.writable) throw new Error('La sesión SSH finalizó.');
    if (child.stdin.writableLength > 32 * 1024 * 1024) throw new Error('Cola SSH llena.');
    return child.stdin.write(bytes);
  }

  async function upload(transfer: Transfer) {
    for (const file of transfer.files) {
      if (!live()) throw new Error('La autorización SSH ha cambiado.');
      if (!write(frame({ name: file.name, data: file.content.toString('base64') }))) {
        const input = child!.stdin;
        await new Promise<void>((resolve, reject) => {
          const drain = () => { input.off('close', stop); resolve(); };
          const stop = () => { input.off('drain', drain); reject(new Error('Se interrumpió la transferencia SSH.')); };
          input.once('drain', drain);
          input.once('close', stop);
        });
      }
    }
    transfer.files.length = 0;
    phase = 'install';
    write(frame({ type: 'package.end' }));
  }

  async function launch() {
    const target = sshTarget(options.target);
    const runtime = await fs.promises.readFile(path.join(__dirname, '..', '..', '..', '..', 'ssh-host', 'runtime.cjs'));
    if (!live()) return fail('La autorización SSH cambió durante la preparación.');
    const transfer = await options.read();
    if (!live()) return fail('La autorización SSH cambió durante la preparación.');
    child = spawn(options.executable ?? 'ssh', [
      '-T', '-x', '-a', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
      '-o', 'ConnectTimeout=10', '-o', 'ClearAllForwardings=yes', '-o', 'PermitLocalCommand=no',
      '-o', 'ControlPath=none', '-o', 'ServerAliveInterval=10', '-o', 'ServerAliveCountMax=2',
      '--', target, serverCommand(runtime.length),
    ], { stdio: 'pipe', windowsHide: true });
    child.on('error', () => fail('No se pudo iniciar el cliente OpenSSH.'));
    child.stdin.on('error', disconnected);
    child.stdout.on('error', disconnected);
    child.stderr.on('error', disconnected);
    child.stderr.resume();
    child.on('close', code => fail(code === 255 ? 'OpenSSH no pudo verificar el equipo o conectar sin interacción.' :
      code === 72 || code === 2 ? 'El equipo SSH requiere Node.js 18 o posterior disponible en PATH.' :
        'El proceso de Forge terminó durante el inicio por SSH.', code));

    let start = Date.now(), count = 0, bytes = 0;
    const frames = new Frames(value => {
      if (phase === 'closed') return;
      if (++count > 2048) return fail('Demasiados mensajes por segundo desde la extensión SSH.');
      const signal = value as { type?: string; version?: number };
      if (phase === 'starting' && signal?.type === 'hello' && signal.version === serverVersion) {
        phase = 'upload';
        void upload(transfer).catch(() => fail('Se interrumpió la transferencia de la extensión SSH.'));
      } else if (phase === 'install' && signal?.type === 'installed' && handshake) {
        phase = 'running';
        write(frame(handshake));
      } else if (phase === 'running' && isRpcEnvelope(value)) {
        if (handshake && value.id === handshake.id && (value.kind === 'response' || value.kind === 'error'))
          handshake = undefined;
        for (const listener of incoming) listener(value);
      } else fail('El proceso remoto envió un mensaje de arranque inesperado.');
    });
    child.stdout.on('data', data => {
      if (Date.now() - start > 1000) { start = Date.now(); count = 0; bytes = 0; }
      bytes += data.length;
      if (bytes > 64 * 1024 * 1024) return fail('Demasiados datos desde la extensión SSH.');
      try { frames.write(data); } catch { fail('La respuesta SSH no respeta el protocolo de Forge.'); }
    });
    // No following bytes are written until the server acknowledges startup.
    write(runtime);
  }
  return {
    kill: close,
    onExit(listener) { exits.add(listener); return () => { exits.delete(listener); }; },
    transport: {
      send(envelope) {
        if (phase === 'running') {
          if (!live() && envelope.kind === 'request' && envelope.method === 'lifecycle.shutdown') {
            write(frame({ ...envelope, payload: {} }), true);
          } else if (!live() && (envelope.kind === 'error' || envelope.kind === 'response')) {
            // Teardown may need to answer a pending watcher disposal. Only
            // cancellation, never data, can cross after revocation.
            write(frame({ ...envelope, kind: 'error', payload: { code: 'CANCELLED', message: 'Fin de sesión.' } }), true);
          } else write(frame(envelope));
        } else if (phase === 'starting' && !handshake && envelope.kind === 'request' && envelope.method === 'lifecycle.initialize') {
          handshake = envelope;
          void launch().catch(error => fail(error instanceof Error ? error.message : 'No se pudo preparar el paquete SSH.'));
        } else throw new Error('El proceso SSH no está disponible.');
      },
      onMessage(listener) { incoming.add(listener); return () => { incoming.delete(listener); }; },
      close,
    },
  };
}

export function createSshLauncher(options: SshLaunch): HostProcessLauncher {
  return { spawn: () => start(options) };
}
