import { RpcError } from './rpc-protocol';

export type SecretOperation =
  | { op: 'get' | 'delete'; key: string }
  | { op: 'store'; key: string; value: string };
export type SecretAnswer = { found: boolean; value?: string } | { changed: boolean };

export function decodeSecretOperation(raw: unknown): SecretOperation {
  const request = raw as SecretOperation | null;
  if (typeof request?.key === 'string' && request.key.length > 0 && request.key.length <= 1024) {
    const { op, key } = request;
    if (op === 'get' || op === 'delete') return { op, key };
    if (op === 'store' && typeof request.value === 'string' && request.value.length <= 64 * 1024) {
      return { op, key, value: request.value };
    }
  }
  // This error can surface in the host log. Never interpolate user input.
  throw new RpcError('INVALID_PAYLOAD', 'Solicitud de almacenamiento seguro inválida.');
}
