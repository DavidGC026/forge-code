import path from 'node:path';
import fs from 'node:fs';
import { createBootstrapResponder } from '../extension-host/bootstrap';
import { createSshRuntime } from './runtime';
import { isExtensionHostDescriptor, isRpcEnvelope, type ExtensionHostDescriptor } from '../extensions/domain/rpc-protocol';
import { frame, Frames, serverVersion } from './wire';
import { RemoteInstall } from './install';

// Keep console.log and libraries that write to stdout out of the RPC
// stream. A malformed frame still terminates this one extension only.
const sendBytes = process.stdout.write.bind(process.stdout);
process.stdout.write = process.stderr.write.bind(process.stderr) as typeof process.stdout.write;
const finish = (code: number) => process.exit(code);
function send(value: unknown) {
  if (process.stdout.writableLength > 32 * 1024 * 1024) finish(1);
  sendBytes(frame(value));
}

if (Number(process.versions.node.split('.')[0]) < 18) finish(2);
const dir = path.join(__dirname, 'extension');
let install: RemoteInstall | undefined = new RemoteInstall(dir);
let descriptor: ExtensionHostDescriptor | undefined;
let started = false;
const respond = createBootstrapResponder({
  now: Date.now, nodeVersion: process.versions.node, notify: send,
  exit: () => setTimeout(() => finish(0), 3250).unref(),
  createRuntime: input => createSshRuntime(input, descriptor!),
});

function initialize(payload: unknown) {
  const data = payload as { extensions?: unknown[]; workspace?: unknown; trust?: unknown };
  const incoming = data?.extensions?.[0];
  if (!Array.isArray(data?.extensions) || data.extensions.length !== 1 ||
    !isExtensionHostDescriptor(incoming) || incoming.target !== 'ssh' || !incoming.main ||
    !data.trust || typeof data.workspace !== 'string' || !path.isAbsolute(data.workspace) ||
    fs.realpathSync(data.workspace) !== data.workspace) throw new Error('Carpeta SSH inválida.');
  process.chdir(data.workspace);
  descriptor = {
    ...incoming, dir, globalStoragePath: path.join(__dirname, 'global'),
    workspaceStoragePath: path.join(__dirname, 'workspace'),
  };
  data.extensions = [descriptor];
  started = true;
}

const frames = new Frames(value => {
  if (install) {
    if ((value as { type?: string })?.type === 'package.end') {
      install = undefined;
      send({ type: 'installed' });
    } else install.add(value);
    return;
  }
  if (!isRpcEnvelope(value)) return finish(1);
  if (value.method === 'lifecycle.initialize' && value.kind === 'request') {
    if (started) return finish(1);
    initialize(value.payload);
  }
  if (!started) return finish(1);
  void Promise.resolve(respond(value)).then(reply => { if (reply) send(reply); }).catch(() => finish(1));
});
process.stdin.on('data', chunk => {
  try { frames.write(chunk); } catch { finish(1); }
});
process.stdin.on('end', () => finish(0));
process.stdin.on('error', () => finish(1));
process.stdout.on('error', () => finish(1));
send({ type: 'hello', version: serverVersion });
