import fs from 'node:fs';
import zlib from 'node:zlib';
import { TextDecoder } from 'node:util';

// Single-volume ZIP with STORED and DEFLATE entries. Central directory
// fields bound every read. Shared by the package and signature archives.
const endSignature = 0x06054b50;
const entrySignature = 0x02014b50;
const headerSignature = 0x04034b50;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
export const maxArchiveBytes = 256 * 1024 * 1024;
export class ZipError extends Error {}

export type ZipEntry = {
  name: string;
  size: number;
  compressedSize: number;
  isDirectory: boolean;
  isSymlink: boolean;
  getData(maxBytes?: number): Buffer;
};

function check(valid: unknown): asserts valid {
  if (!valid) throw new ZipError('El archivo ZIP está dañado, incompleto o utiliza un formato incompatible.');
}

// Electron 28 ships Node 18 without zlib.crc32. This is the standard
// checksum on the uncompressed bytes, separate from VSIX authentication.
const table = Uint32Array.from({ length: 256 }, (_, start) => {
  let value = start;
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value;
});
const nativeCrc = (zlib as typeof zlib & { crc32?(data: Buffer): number }).crc32;
function crc32(bytes: Buffer) {
  if (nativeCrc) return nativeCrc(bytes);
  let value = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) value = table[(value ^ bytes[i]) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

export function readArchive(file: string, limit = maxArchiveBytes) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0));
  try {
    const info = fs.fstatSync(fd);
    check(info.isFile() && info.size >= 22);
    if (info.size > limit) throw new ZipError('El archivo ZIP excede el tamaño permitido.');
    const bytes = Buffer.allocUnsafe(info.size);
    let offset = 0;
    while (offset < info.size) {
      const length = fs.readSync(fd, bytes, offset, info.size - offset, offset);
      check(length > 0);
      offset += length;
    }
    check(fs.fstatSync(fd).size === info.size);
    return bytes;
  } finally { fs.closeSync(fd); }
}

function directory(buffer: Buffer) {
  const first = Math.max(0, buffer.length - 22 - 65535);
  for (let i = buffer.length - 22; i >= first; i--) {
    if (buffer.readUInt32LE(i) !== endSignature || i + 22 + buffer.readUInt16LE(i + 20) !== buffer.length) continue;
    const count = buffer.readUInt16LE(i + 10);
    const size = buffer.readUInt32LE(i + 12);
    const begin = buffer.readUInt32LE(i + 16);
    check(buffer.readUInt32LE(i + 4) === 0 && buffer.readUInt16LE(i + 8) === count);
    check(count < 0xffff && count * 46 <= size && begin + size === i);
    return { begin, end: i, count };
  }
  throw new ZipError('El ZIP no contiene un directorio central completo.');
}

export function readZipEntries(input: string | Buffer, limit = 40_000): ZipEntry[] {
  const buf = typeof input === 'string' ? readArchive(input) : input;
  const { begin, end, count } = directory(buf);
  check(count <= limit);
  const entries: ZipEntry[] = [];
  const spans: { start: number; end: number }[] = [];
  let offset = begin;
  for (let i = 0; i < count; i++) {
    check(offset + 46 <= end && buf.readUInt32LE(offset) === entrySignature);
    const flags = buf.readUInt16LE(offset + 8);
    const method = buf.readUInt16LE(offset + 10);
    const checksum = buf.readUInt32LE(offset + 16);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const size = buf.readUInt32LE(offset + 24);
    const nameLength = buf.readUInt16LE(offset + 28);
    const extra = buf.readUInt16LE(offset + 30);
    const comment = buf.readUInt16LE(offset + 32);
    const attributes = buf.readUInt32LE(offset + 38);
    const local = buf.readUInt32LE(offset + 42);
    const next = offset + 46 + nameLength + extra + comment;
    check(next <= end && nameLength > 0 && nameLength <= 4096 && buf.readUInt16LE(offset + 34) === 0);
    check((flags & ~0x080e) === 0 && (method === 0 || method === 8) && size < 0xffffffff);
    check(method !== 0 || compressedSize === size);
    check(local + 30 <= begin && buf.readUInt32LE(local) === headerSignature &&
      buf.readUInt16LE(local + 6) === flags && buf.readUInt16LE(local + 8) === method &&
      buf.readUInt16LE(local + 26) === nameLength);
    const rawName = buf.subarray(offset + 46, offset + 46 + nameLength);
    check(rawName.equals(buf.subarray(local + 30, local + 30 + nameLength)));
    const start = local + 30 + nameLength + buf.readUInt16LE(local + 28);
    let stop = start + compressedSize;
    check(stop <= begin);
    if (flags & 8) {
      // A streamed entry stores sizes in a descriptor after its data.
      if (stop + 16 <= begin && buf.readUInt32LE(stop) === 0x08074b50 && buf.readUInt32LE(stop + 4) === checksum)
        stop += 4;
      check(stop + 12 <= begin && buf.readUInt32LE(stop) === checksum &&
        buf.readUInt32LE(stop + 4) === compressedSize && buf.readUInt32LE(stop + 8) === size);
      stop += 12;
    } else {
      check(buf.readUInt32LE(local + 14) === checksum && buf.readUInt32LE(local + 18) === compressedSize &&
        buf.readUInt32LE(local + 22) === size);
    }
    spans.push({ start: local, end: stop });
    let name: string;
    try { name = utf8.decode(rawName).replace(/\\/g, '/'); }
    catch { throw new ZipError('El ZIP contiene un nombre de archivo que no está en UTF-8.'); }
    check(!name.includes('\0'));
    entries.push({
      name, size, compressedSize, isDirectory: name.endsWith('/'),
      isSymlink: ((attributes >>> 16) & 0xf000) === 0xa000,
      getData(maxBytes = 128 * 1024 * 1024) {
        check(size <= maxBytes);
        const raw = buf.subarray(start, start + compressedSize);
        let data: Buffer;
        try {
          data = method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, size) });
        } catch { throw new ZipError('No se pudo descomprimir una entrada del ZIP dentro de su tamaño declarado.'); }
        check(data.length === size && crc32(data) === checksum);
        return data;
      },
    });
    offset = next;
  }
  check(offset === end);
  spans.sort((a, b) => a.start - b.start);
  for (let i = 1; i < spans.length; i++) check(spans[i - 1].end <= spans[i].start);
  return entries;
}
