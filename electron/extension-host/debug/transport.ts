import fs from 'fs';
import net from 'net';
import path from 'path';
import { spawn } from 'child_process';
import type { Readable, Writable } from 'stream';
import {
  DebugAdapterExecutable, DebugAdapterInlineImplementation, DebugAdapterNamedPipeServer, DebugAdapterServer,
  type Descriptor, type Message,
} from '../vscode-api/debug-types';
import { DapReader, frame, MAX_FRAME } from './framing';

export type AdapterEvents = {
  message(message: Message): void;
  output(text: string): void;
  error(error: Error): void;
  exit(code?: number, signal?: string): void;
};
export type Transport = { send(message: Message): void; dispose(): void };

function streams(read: Readable, write: Writable, events: AdapterEvents, close: () => void): Transport {
  const reader = new DapReader(events.message);
  let disposed = false;
  const fail = (error: Error) => { if (!disposed) events.error(error); };
  read.on('error', fail);
  if (read !== (write as unknown)) write.on('error', fail);
  read.on('data', (data: Buffer) => {
    if (disposed) return;
    try { reader.push(data); }
    catch { fail(new Error('Respuesta DAP inválida.')); }
  });
  return {
    send(message) {
      if (disposed || write.destroyed || write.writableLength > MAX_FRAME) throw new Error('El adaptador no acepta mensajes.');
      write.write(frame(message));
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      close();
    },
  };
}

export function connectAdapter(descriptor: Descriptor, workspace: string, events: AdapterEvents): Transport {
  if (descriptor instanceof DebugAdapterInlineImplementation) {
    const adapter = descriptor.implementation;
    const sub = adapter.onDidSendMessage(message => events.message(message));
    return {
      send: message => adapter.handleMessage(message),
      dispose() { sub.dispose(); adapter.dispose(); },
    };
  }
  if (descriptor instanceof DebugAdapterExecutable) {
    const { command, args, options } = descriptor;
    if (!command || !Array.isArray(args) || args.length > 512 || args.some(value => typeof value !== 'string'))
      throw new Error('Ejecutable de depuración inválido.');
    const cwd = options?.cwd ? path.resolve(workspace, options.cwd) : workspace;
    const env = { ...process.env, ...options?.env };
    if (command === process.execPath && process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';
    const child = spawn(command, args, { cwd, env, windowsHide: true, stdio: 'pipe', shell: false });
    child.once('error', events.error);
    child.once('close', (code, signal) => events.exit(code ?? undefined, signal ?? undefined));
    child.stderr.on('error', events.error);
    child.stderr.setEncoding('utf8').on('data', events.output);
    return streams(child.stdout, child.stdin, events, () => {
      child.stdin.end();
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill();
      const timer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, 1000);
      timer.unref();
      child.once('close', () => clearTimeout(timer));
    });
  }
  let socket: net.Socket;
  if (descriptor instanceof DebugAdapterServer) {
    const host = descriptor.host ?? '127.0.0.1';
    const port = descriptor.port;
    if (!['127.0.0.1', '::1', 'localhost'].includes(host) || !Number.isInteger(port) || port < 1 || port > 65535)
      throw new Error('El adaptador debe escuchar en una dirección local.');
    socket = net.createConnection({ host: host === 'localhost' ? '127.0.0.1' : host, port });
  } else if (descriptor instanceof DebugAdapterNamedPipeServer) {
    const endpoint = descriptor.path;
    const valid = process.platform === 'win32' ? /^\\\\\.\\pipe\\[^\\/]+$/i.test(endpoint)
      : path.isAbsolute(endpoint) && fs.statSync(endpoint).isSocket();
    if (!valid) throw new Error('Se requiere una tubería local para el adaptador.');
    socket = net.createConnection(endpoint);
  } else throw new Error('Tipo de adaptador no admitido.');
  socket.once('close', () => events.exit());
  return streams(socket, socket, events, () => socket.destroy());
}
