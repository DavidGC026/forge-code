import { fileStat, namedEntries, isVirtualBytes, mountLimits, type FileReply,
  type ProviderCall, type VirtualFileEvent } from '../../domain/virtual-files';
import type { FileSystemErrorCode } from '../../domain/file-access';
import { ExtensionFileSystemError } from '../extension-file-system';

const errors: Record<FileSystemErrorCode, string> = {
  FileNotFound: 'No se encontró el recurso virtual.',
  FileExists: 'Ya existe un recurso con ese nombre.',
  FileNotADirectory: 'El recurso no es una carpeta.',
  FileIsADirectory: 'El recurso es una carpeta.',
  NoPermissions: 'No tienes acceso a este recurso virtual.',
  Unavailable: 'El proveedor de archivos no está disponible.',
};
export function fail(code: FileSystemErrorCode = 'NoPermissions'): never {
  throw new ExtensionFileSystemError(code, errors[code]);
}

export type Provider = {
  id: number; owner: string; scheme: string; readonly: boolean; sensitive: boolean;
  writes?: Promise<void>;
};
export type Target = { provider: Provider; uri: string; writable: boolean; live(): boolean };
export type Transport = (owner: string, event: VirtualFileEvent) => Promise<unknown>;

export class ProviderIO {
  private pending = 0;
  private queued = 0;
  constructor(private readonly send: Transport) {}

  async request(target: Target, event: VirtualFileEvent) {
    if (this.pending >= mountLimits.pending || !target.live()) return fail('Unavailable');
    this.pending++;
    try {
      const reply = await this.send(target.provider.owner, event).catch(() => null) as FileReply | null;
      if (!target.live()) return fail('Unavailable');
      if (reply?.ok === true) return reply.data;
      const code = reply?.code;
      return fail(typeof code === 'string' && Object.prototype.hasOwnProperty.call(errors, code)
        ? code as FileSystemErrorCode : 'Unavailable');
    } finally { this.pending--; }
  }

  private operate(target: Target, args: Omit<ProviderCall, 'uri'>) {
    return this.request(target, { action: 'operate', id: target.provider.id, call: { ...args, uri: target.uri } });
  }

  async stat(target: Target) {
    return fileStat(await this.operate(target, { operation: 'stat' }), !target.writable) ?? fail('Unavailable');
  }
  async list(target: Target) {
    const items = await this.operate(target, { operation: 'readDirectory' });
    return namedEntries(items, target.provider.sensitive) ?? fail('Unavailable');
  }
  async bytes(target: Target) {
    const data = await this.operate(target, { operation: 'readFile' });
    return isVirtualBytes(data) ? data : fail('Unavailable');
  }

  async read(target: Target) {
    const stat = await this.stat(target);
    if (stat.type !== 1) return fail('FileIsADirectory');
    if (stat.size > mountLimits.size) throw new Error('El archivo virtual supera 4 MiB.');
    const bytes = Buffer.from(await this.bytes(target), 'base64');
    try {
      if (bytes.includes(0)) throw new Error();
      const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      return { content, writable: target.writable && stat.permissions !== 1 };
    } catch { throw new Error('Este archivo virtual no es texto UTF-8.'); }
  }

  /** Bound both the active requests and the queue. A queued operation
   * captures the mount identity, never a string resolved after a remount. */
  async serialize<T>(target: Target, fn: () => Promise<T>): Promise<T> {
    if (!target.writable) return fail();
    if (this.queued >= 16) return fail('Unavailable');
    this.queued++;
    const task = (target.provider.writes ?? Promise.resolve()).then(() => target.live() ? fn() : fail('Unavailable'));
    const tail = target.provider.writes = task.then(() => {}, () => {});
    try { return await task; }
    finally {
      this.queued--;
      if (target.provider.writes === tail) delete target.provider.writes;
    }
  }

  async writable(target: Target, allowMissing = false) {
    if (!target.writable) return fail();
    try {
      const stat = await this.stat(target);
      if (stat.permissions === 1) return fail();
      return stat;
    } catch (err) {
      if (allowMissing && err instanceof ExtensionFileSystemError && err.code === 'FileNotFound') return;
      throw err;
    }
  }
  async write(target: Target, args: Omit<ProviderCall, 'uri'>) {
    if (!target.writable || args.operation === 'writeFile' && !isVirtualBytes(args.content)) return fail();
    await this.operate(target, args);
  }
}
