import { createHash, createPublicKey, verify } from 'node:crypto';
import { readZipEntries } from '../../../zip';
import { ExtensionInstallError } from '../../domain/extension-install-error';
import type { RegistryHttp } from './http';

export type Artifacts = { download: string; sha256?: string; signature?: string; publicKey?: string };

const invalid = () => new ExtensionInstallError('integrity-failed',
  'La firma o la huella publicada no coincide con el paquete de Open VSX.');

/** Open VSX signs the complete VSIX bytes. The public key and digest
 * are acquired from the registry over HTTPS. This authenticates the
 * registry's artifact, not the identity or behavior of its publisher. */
export async function verifyPackage(http: RegistryHttp, files: Artifacts, bytes: Buffer) {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (files.sha256) {
    const digest = (await http.bytes(files.sha256, 4096)).toString('utf8').trim().split(/\s+/)[0].toLowerCase();
    if (digest !== sha256) throw invalid();
  }
  if (files.signature || files.publicKey) {
    if (!files.signature || !files.publicKey) throw invalid();
    const keyUrl = http.url(files.publicKey);
    if (!/^\/api\/-\/public-key\/[0-9a-f-]{36}$/i.test(keyUrl.pathname) || keyUrl.search) throw invalid();
    const [archive, pem] = await Promise.all([
      http.bytes(files.signature, 4 * 1024 * 1024), http.bytes(files.publicKey, 16 * 1024),
    ]);
    try {
      const entries = readZipEntries(archive, 16).filter(entry => entry.name === '.signature.sig');
      if (entries.length !== 1 || entries[0].isSymlink || entries[0].size !== 64) throw invalid();
      const key = createPublicKey(pem);
      if (key.asymmetricKeyType !== 'ed25519' || !verify(null, bytes, key, entries[0].getData(64))) throw invalid();
      return { sha256, verification: 'signature' as const };
    } catch { throw invalid(); }
  }
  return { sha256, verification: files.sha256 ? 'sha256' as const : 'unverified' as const };
}
