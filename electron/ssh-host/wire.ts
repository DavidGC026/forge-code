/** One unsigned network-order length per UTF-8 JSON value. No JavaScript
 * deserialisation, implicit code loading, or line-based file escaping. */
export const maxFrame = 24 * 1024 * 1024;
export const maxTotal = 64 * 1024 * 1024;
export const maxFile = 16 * 1024 * 1024;
export const maxFiles = 10000;
export const serverVersion = 1;

export function frame(value: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(value), 'utf8');
  if (!body.length || body.length > maxFrame) throw new Error('Mensaje SSH demasiado grande.');
  const header = Buffer.alloc(4);
  header.writeUInt32BE(body.length);
  return Buffer.concat([header, body]);
}

export class Frames {
  private header = Buffer.alloc(4);
  private body?: Buffer;
  private cursor = 0;
  constructor(private receive: (value: unknown) => void) {}

  write(data: Buffer) {
    for (let offset = 0; offset < data.length;) {
      const target = this.body ?? this.header;
      const count = Math.min(target.length - this.cursor, data.length - offset);
      data.copy(target, this.cursor, offset, offset + count);
      offset += count;
      this.cursor += count;
      if (this.cursor !== target.length) continue;
      this.cursor = 0;
      if (this.body) {
        this.body = undefined;
        this.receive(JSON.parse(target.toString('utf8')));
      } else {
        const length = target.readUInt32BE();
        if (length === 0 || length > maxFrame) throw new Error('El canal SSH recibió una longitud inválida.');
        this.body = Buffer.allocUnsafe(length);
      }
    }
  }

  end() {
    if (this.cursor !== 0 || this.body) throw new Error('El canal SSH se interrumpió durante un mensaje.');
  }
}

export function packageName(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 4096 || /[\\:\x00-\x1f\x7f]/.test(value))
    throw new Error('Nombre de archivo inválido en el paquete remoto.');
  const parts = value.split('/');
  if (parts.length > 64 || parts.some(part => !part || part === '.' || part === '..' || part === '.git'))
    throw new Error('Ruta no permitida en el paquete remoto.');
  return value;
}

export type PackageFile = { name: string; content: Buffer };
