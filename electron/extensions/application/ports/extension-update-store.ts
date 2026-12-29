import type { PendingUpdate, UpdateSettings } from '../../domain/extension-updates';

export interface ExtensionUpdateStore {
  settings(): UpdateSettings;
  configure(settings: UpdateSettings): void;
  pending(): PendingUpdate[];
  stage(entry: PendingUpdate, file: string, valid: () => boolean): Promise<void>;
  file(entry: PendingUpdate): string;
  discard(entry: PendingUpdate): void;
  sweep(): void;
}
