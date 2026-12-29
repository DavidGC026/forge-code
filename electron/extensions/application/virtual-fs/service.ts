import { customResource } from '../../domain/virtual-documents';
import { fileOperations, inMount, isVirtualBytes, mountAddress, mountChild, mountLimits,
  type MountRequest, type MountResponse, type ProviderCall } from '../../domain/virtual-files';
import { ExtensionFileSystemError } from '../extension-file-system';
import { MountRegistry, type Scope } from './registry';
import { fail } from './provider-io';

function parent(uri: string) {
  const address = mountAddress(uri);
  if (!address?.parts.length) return fail();
  const end = uri.lastIndexOf('/');
  return uri.slice(0, address.parts.length === 1 ? end + 1 : end);
}

function bytes(text: unknown) {
  if (typeof text !== 'string' || text.includes('\0') || text.length > mountLimits.size ||
      Buffer.byteLength(text) > mountLimits.size) throw new Error('Se requiere texto UTF-8 de hasta 4 MiB.');
  const buffer = Buffer.from(text);
  if (buffer.toString('utf8') !== text) throw new Error('Texto UTF-8 inválido.');
  return buffer.toString('base64');
}

function protectRoot(target: Scope) {
  if (!mountAddress(target.uri)?.parts.length || target.uri === target.root?.info.uri) fail();
}

export class MountService extends MountRegistry {
  constructor(ports: ConstructorParameters<typeof MountRegistry>[0],
    private readonly open: (uri: string, dirtyOnly: boolean) => boolean) { super(ports); }

  handles(payload: unknown) {
    const data = payload as Partial<ProviderCall>;
    return [data?.uri, data?.target].some(value => typeof value === 'string' && customResource(value));
  }

  async authorise(owner: string, uri: string, write = false) {
    const target = this.resolve(uri, owner);
    if (!target.root || target.uri !== uri) return fail();
    if (write) await this.io.writable(target);
    return target.uri;
  }

  async document(owner: string, uri: string) {
    const target = this.resolve(uri, owner);
    if (!target.root) return fail();
    const { content } = await this.io.read(target);
    return { uri: target.uri, version: 1, isDirty: false, languageId: 'plaintext', content };
  }

  private async directory(uri: string, actor: number | string) {
    const dir = this.resolve(uri, actor);
    if ((await this.io.writable(dir))?.type !== 2) fail('FileNotADirectory');
  }

  /** Strictly partition local, SSH and provider calls, including both
   * operands of a move. No operation here delegates to the native disk. */
  async handle(actor: string | number, operation: string, payload: unknown) {
    const data = payload as Partial<ProviderCall>;
    const target = this.resolve(data?.uri, actor);
    const { uri, provider } = target;
    if (!fileOperations.some(name => name === operation)) return fail();
    switch (operation) {
      case 'stat': return this.io.stat(target);
      case 'readDirectory': return { entries: (await this.io.list(target)).map(([name, type]) => ({ name, type })) };
      case 'readFile': return { data: await this.io.bytes(target) };
    }
    protectRoot(target);
    let destination: Scope | undefined;
    if (operation === 'rename' || operation === 'copy') {
      destination = this.resolve(data.target, actor);
      protectRoot(destination);
      if (destination.provider !== provider || target.root !== destination.root ||
          mountAddress(destination.uri)?.authority !== mountAddress(uri)?.authority ||
          inMount(uri, destination.uri) || inMount(destination.uri, uri)) return fail();
    }
    return this.io.serialize(target, async () => {
      if (destination && !destination.live()) return fail('Unavailable');
      if ((operation === 'delete' || operation === 'rename') && this.open(uri, false))
        throw new Error('Cierra los archivos abiertos antes de moverlos o eliminarlos.');
      if (destination && this.open(destination.uri, false)) return fail();
      const stat = await this.io.writable(target, operation === 'writeFile' || operation === 'createDirectory');
      if (!stat || operation === 'delete' || operation === 'rename') await this.directory(parent(uri), actor);
      const changes = [{ uri, type: stat ? 1 : 2 }];
      if (operation === 'writeFile') {
        if (!isVirtualBytes(data.content)) return fail();
        if (stat && data.overwrite === false) return fail('FileExists');
        if (stat && stat.type !== 1) return fail('FileIsADirectory');
        if (!stat && data.create === false) return fail('FileNotFound');
        await this.io.write(target, { operation, content: data.content, create: data.create !== false, overwrite: data.overwrite !== false });
      } else if (operation === 'createDirectory') {
        if (stat && stat.type !== 2) return fail('FileExists');
        if (stat) return { ok: true };
        await this.io.write(target, { operation });
      } else if (operation === 'delete') {
        await this.io.write(target, { operation, recursive: data.recursive === true });
        changes[0].type = 3;
      } else if ((operation === 'rename' || operation === 'copy') && destination) {
        const existing = await this.io.writable(destination, true);
        if (existing && data.overwrite !== true) return fail('FileExists');
        await this.directory(parent(destination.uri), actor);
        await this.io.write(target, { operation, target: destination.uri, overwrite: data.overwrite === true });
        if (operation === 'rename') changes[0].type = 3;
        else changes.length = 0;
        changes.push({ uri: destination.uri, type: existing ? 1 : 2 });
      } else return fail();
      this.notify(provider, changes);
      return { ok: true };
    });
  }

  private save(target: Scope, text: string, expected: string | null): Promise<MountResponse['save']> {
    protectRoot(target);
    const content = bytes(text);
    if (expected !== null) bytes(expected);
    return this.io.serialize(target, async () => {
      let disk: string | null;
      try {
        const data = await this.io.read(target);
        if (!data.writable) return fail();
        disk = data.content;
      } catch (err) {
        if (!(err instanceof ExtensionFileSystemError) || err.code !== 'FileNotFound') throw err;
        disk = null;
      }
      if (disk !== expected) return { saved: false, disk } as const;
      if (disk === null) await this.directory(parent(target.uri), target.root!.info.key);
      await this.io.write(target, { operation: 'writeFile', content, create: disk === null, overwrite: disk !== null });
      this.notify(target.provider, [{ type: disk === null ? 2 : 1, uri: target.uri }]);
      return { saved: true } as const;
    });
  }

  async request(query: MountRequest): Promise<MountResponse[keyof MountResponse]> {
    if (query?.action === 'mount') return this.mount(query.owner, query.uri, query.writable === true);
    if (!Number.isSafeInteger(query?.key)) return fail();
    const actor = query.key;
    if (query.action === 'unmount') {
      const root = this.snapshot().folders.find(folder => folder.key === actor);
      if (root && this.open(root.uri, true)) throw new Error('Guarda o descarta los cambios antes de desconectar esta carpeta.');
      return this.unmount(actor);
    }
    const target = this.resolve(query.uri, actor);
    const { uri, provider } = target;
    switch (query.action) {
      case 'list': return this.io.list(target);
      case 'read': return { uri, owner: provider.owner, key: actor, ...await this.io.read(target) };
      case 'save': return this.save(target, query.content, query.expected);
      case 'create': {
        const child = mountChild(uri, query.name);
        if (!child) throw new Error('Nombre de recurso inválido.');
        await this.handle(actor, query.directory === true ? 'createDirectory' : 'writeFile',
          { uri: child, content: '', create: true, overwrite: false });
        return child;
      }
      case 'rename': {
        const next = mountChild(parent(uri), query.name);
        if (!next) throw new Error('Nombre de recurso inválido.');
        await this.handle(actor, 'rename', { uri, target: next, overwrite: false });
        return next;
      }
      case 'delete': await this.handle(actor, 'delete', { uri, recursive: false }); return true;
      default: return fail();
    }
  }
}
