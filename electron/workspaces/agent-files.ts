import fs from 'node:fs';
import path from 'node:path';
import { saveBytes } from '../document-save';
import { localPath, readLocalText } from './local-files';

export const MAX_FILE_BYTES = 1_500_000;

export function privateFile(name: string) {
  return (/^\.env(?:\.|$)/i.test(name) && name !== '.env.example')
    || /^(?:\.npmrc|\.netrc|\.pypirc|\.git-credentials|id_(?:rsa|dsa|ed25519|ecdsa))$|\.(?:pem|p12|pfx|key)$/i.test(name);
}

const forbidden = new Set(['node_modules', 'dist', 'dist-electron', '.git', '.forge', '.ssh', '.gnupg']);
export function agentPath(root: string, input: string) {
  const { target, parts } = localPath(root, input);
  if (parts.some(part => forbidden.has(part.toLowerCase()) || privateFile(part)))
    throw new Error('La ruta contiene archivos excluidos del contexto del agente.');
  return target;
}

export function previewFile(workspace: string, input: string) {
  const target = agentPath(workspace, input);
  return { path: target, before: readLocalText(target, MAX_FILE_BYTES) };
}

export function leerArchivo(workspace: string, input: string) {
  const { path: target, before } = previewFile(workspace, input);
  if (before === null) throw new Error('Archivo no encontrado.');
  return { path: target, content: before, bytes: Buffer.byteLength(before) };
}

/** Never turn an unreadable file into an empty baseline. The renderer has
 * to provide the exact disk revision reviewed by the user, including null
 * when the proposed operation creates a file. */
export function escribirArchivo(workspace: string, input: string, content: string, expected: string | null) {
  if (typeof content !== 'string' || content.includes('\0') || (expected !== null && typeof expected !== 'string'))
    throw new Error('Falta el contenido o la versión revisada.');
  const bytes = Buffer.from(content);
  if (bytes.length > MAX_FILE_BYTES || bytes.toString('utf8') !== content)
    throw new Error('El texto no es válido o excede el tamaño permitido.');
  const { path: full, before } = previewFile(workspace, input);
  const conflict = 'El archivo cambió desde la revisión. Se conservaron los cambios del disco.';
  if (before !== expected) throw new Error(conflict);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const target = agentPath(workspace, input);
  const saved = saveBytes(target, bytes, expected === null ? null : Buffer.from(expected), MAX_FILE_BYTES);
  if (!saved.saved) throw new Error(conflict);
  return { path: full, existed: before !== null, bytes: bytes.length };
}
