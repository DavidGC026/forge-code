import { RpcError } from '../domain/rpc-protocol';
import { decodeSecretOperation, type SecretAnswer } from '../domain/secret-storage';

export interface SecretRepository {
  read(owner: string): Map<string, string>;
  write(owner: string, values: ReadonlyMap<string, string>): void;
}

/** Main is the sole writer. One synchronous read/update/write per request
 * keeps concurrent store calls serialized and avoids a plaintext cache. */
export class ExtensionSecrets {
  private owners = new Set<string>();

  constructor(private readonly repository: SecretRepository, private readonly trusted: () => boolean) {}

  begin(owners: readonly string[]) {
    this.owners = new Set(owners);
  }

  release(owner: string) { this.owners.delete(owner); }

  handle(owner: string, payload: unknown): SecretAnswer {
    if (!owner || !this.owners.has(owner) || !this.trusted()) {
      throw new RpcError('HOST_UNAVAILABLE', 'El almacenamiento seguro requiere una extensión activa y una carpeta de confianza.');
    }
    const request = decodeSecretOperation(payload);
    const { key } = request;
    try {
      const values = this.repository.read(owner);
      const current = values.get(key);
      if (request.op === 'get') return current === undefined ? { found: false } : { found: true, value: current };
      if (request.op === 'store') {
        if (current === request.value) return { changed: false };
        values.set(key, request.value);
      } else if (!values.delete(key)) return { changed: false };
      this.repository.write(owner, values);
      return { changed: true };
    } catch {
      // Avoid including keyring errors, paths, the requested key or its value
      // in diagnostics. There is intentionally no unencrypted fallback.
      throw new RpcError('HOST_UNAVAILABLE', 'No se pudo usar el almacén cifrado del sistema. Comprueba que el llavero esté disponible y desbloqueado.');
    }
  }
}
