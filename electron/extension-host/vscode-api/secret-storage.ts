import { EventEmitter } from './primitives';
import { RpcError } from '../../extensions/domain/rpc-protocol';
import { decodeSecretOperation, type SecretAnswer, type SecretOperation } from '../../extensions/domain/secret-storage';

export type SecretRequest = (request: SecretOperation) => Promise<unknown>;

export class SecretStorage {
  private readonly changes = new EventEmitter<{ key: string }>();
  readonly onDidChange = this.changes.event;
  private active = true;

  constructor(private readonly request?: SecretRequest) {}

  private async send(operation: SecretOperation) {
    if (!this.active || !this.request) throw new RpcError('HOST_UNAVAILABLE', 'El almacenamiento seguro no está conectado.');
    const result = await this.request(decodeSecretOperation(operation)) as SecretAnswer;
    if (!this.active) throw new RpcError('CANCELLED', 'La extensión se desactivó.');
    return result;
  }

  async get(key: string): Promise<string | undefined> {
    const answer = await this.send({ op: 'get', key });
    return answer && 'found' in answer && answer.found ? answer.value : undefined;
  }
  async store(key: string, value: string): Promise<void> {
    const answer = await this.send({ op: 'store', key, value });
    if (answer && 'changed' in answer && answer.changed) this.changes.fire({ key });
  }
  async delete(key: string): Promise<void> {
    const answer = await this.send({ op: 'delete', key });
    if (answer && 'changed' in answer && answer.changed) this.changes.fire({ key });
  }

  dispose() {
    this.active = false;
    this.changes.dispose();
  }
}
