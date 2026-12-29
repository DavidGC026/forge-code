import type { Message } from '../vscode-api/debug-types';

export const MAX_FRAME = 8 * 1024 * 1024;
const HEADER_LIMIT = 8192;

export function frame(message: Message): Buffer {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  if (body.length > MAX_FRAME) throw new Error('El mensaje del depurador es demasiado grande.');
  return Buffer.concat([Buffer.from('Content-Length: ' + body.length + '\r\n\r\n', 'ascii'), body]);
}

export function object(value: unknown): Message {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Message : {};
}

/** Byte count, not JS string length. A single read can split a code
 * point or contain the end of one packet and several more packets. */
export class DapReader {
  private header = Buffer.alloc(0);
  private body?: Buffer;
  private received = 0;
  constructor(private accept: (message: Message) => void) {}

  push(chunk: Buffer) {
    let data: Buffer = chunk;
    while (data.length) {
      if (!this.body) {
        if (this.header.length) data = Buffer.concat([this.header, data]);
        const end = data.indexOf('\r\n\r\n');
        if (end > HEADER_LIMIT || (end < 0 && data.length > HEADER_LIMIT)) throw new Error('Cabecera DAP demasiado larga.');
        if (end < 0) { this.header = Buffer.from(data); return; }
        const headers = data.toString('ascii', 0, end).split('\r\n');
        const lengths = headers.filter(header => /^content-length:/i.test(header));
        const value = lengths[0]?.match(/^content-length:\s*(\d+)\s*$/i)?.[1];
        const length = Number(value);
        if (lengths.length !== 1 || !Number.isSafeInteger(length) || length <= 0 || length > MAX_FRAME)
          throw new Error('Tamaño de mensaje DAP inválido.');
        this.header = Buffer.alloc(0);
        this.received = 0;
        this.body = Buffer.allocUnsafe(length);
        data = data.subarray(end + 4);
      }
      const copied = data.copy(this.body, this.received);
      data = data.subarray(copied);
      this.received += copied;
      if (this.received === this.body.length) {
        const message = object(JSON.parse(this.body.toString('utf8')));
        this.body = undefined;
        this.accept(message);
      }
    }
  }
}
