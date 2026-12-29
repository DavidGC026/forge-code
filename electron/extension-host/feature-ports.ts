export type FeaturePorts = {
  send(owner: string, method: string, payload: unknown): Promise<unknown>;
  document?(file: string): import('./vscode-api/text-document').TextDocument | undefined;
  execute(command: string, args: unknown[]): Promise<unknown>;
  owns(owner: string, command: string): boolean;
  warn(owner: string, text: string): void;
};
