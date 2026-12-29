type Message = Record<string, unknown>;

const HEADER_LIMIT = 8192;

export function frameMessage(message: Message, limit: number, protocol: string): Buffer {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  if (body.length > limit) throw new Error('El mensaje de ' + protocol + ' es demasiado grande.');
  return Buffer.concat([Buffer.from('Content-Length: ' + body.length + '\r\n\r\n', 'ascii'), body]);
}

export function messageObject(value: unknown): Message {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Message : {};
}

/** Byte count, not JS string length. A single read can split a code
 * point or contain the end of one packet and several more packets. */
export class ContentLengthReader {
  private header = Buffer.alloc(0);
  private body?: Buffer;
  private received = 0;
  constructor(
    private readonly accept: (message: Message) => void,
    private readonly limit: number,
    private readonly protocol: string,
  ) {}

  push(chunk: Buffer) {
    let data: Buffer = chunk;
    while (data.length) {
      if (!this.body) {
        if (this.header.length) data = Buffer.concat([this.header, data]);
        const end = data.indexOf('\r\n\r\n');
        if (end > HEADER_LIMIT || (end < 0 && data.length > HEADER_LIMIT)) throw new Error('Cabecera ' + this.protocol + ' demasiado larga.');
        if (end < 0) { this.header = Buffer.from(data); return; }
        const headers = data.toString('ascii', 0, end).split('\r\n');
        const lengths = headers.filter(header => /^content-length:/i.test(header));
        const value = lengths[0]?.match(/^content-length:\s*(\d+)\s*$/i)?.[1];
        const length = Number(value);
        if (lengths.length !== 1 || !Number.isSafeInteger(length) || length <= 0 || length > this.limit)
          throw new Error('Tamaño de mensaje ' + this.protocol + ' inválido.');
        this.header = Buffer.alloc(0);
        this.received = 0;
        this.body = Buffer.allocUnsafe(length);
        data = data.subarray(end + 4);
      }
      const copied = data.copy(this.body, this.received);
      data = data.subarray(copied);
      this.received += copied;
      if (this.received === this.body.length) {
        const message = messageObject(JSON.parse(this.body.toString('utf8')));
        this.body = undefined;
        this.accept(message);
      }
    }
  }
}
