import { RpcError } from '../extensions/domain/rpc-protocol';
import { currentExtension } from './owner';
import { UnsupportedApiError } from './vscode-api/unsupported';
import type { RuntimeFactoryInput } from './responder';

// The request originated in extension code, even when the continuation
// runs later from the message port without an async-local owner.
const requestOwners = new WeakMap<RpcError, string>();

export function attributeRequest(error: RpcError, owner?: string) {
  if (owner) requestOwners.set(error, owner);
  return error;
}

/** An extension can schedule an unobserved promise from activate(), an
 * event or a command. Attribute the failure without persisting its text.
 * Unknown internal faults must still reach the supervisor. */
export function reportRejection(reason: unknown, log: RuntimeFactoryInput['log']): boolean {
  const unsupported = reason instanceof UnsupportedApiError;
  const owner = currentExtension() ?? (unsupported ? reason.extensionId :
    reason instanceof RpcError ? requestOwners.get(reason) : undefined);
  // Cancellation can also arrive after the owner has been disposed.
  if (reason instanceof RpcError && reason.code === 'CANCELLED') return true;
  if (!owner) return false;
  const message = unsupported ? 'Llamada asíncrona no admitida a vscode.' + reason.api
    : 'La extensión dejó una promesa rechazada sin manejar.';
  log('error', message, owner);
  return true;
}

export function handleExtensionRejections(log: RuntimeFactoryInput['log']) {
  process.on('unhandledRejection', reason => {
    if (!reportRejection(reason, log)) throw reason;
  });
}
