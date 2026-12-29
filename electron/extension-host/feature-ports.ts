export type FeaturePorts = {
  send(owner: string, method: string, payload: unknown): Promise<unknown>;
  execute(command: string, args: unknown[]): Promise<unknown>;
  owns(owner: string, command: string): boolean;
  warn(owner: string, text: string): void;
};
