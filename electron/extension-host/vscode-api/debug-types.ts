import { randomUUID } from 'crypto';
import type { Location } from './diagnostics';
import type { Event } from './primitives';

export const DebugConfigurationProviderTriggerKind = Object.freeze({ Initial: 1, Dynamic: 2 });
export const DebugConsoleMode = Object.freeze({ Separate: 0, MergeWithParent: 1 });

export class Breakpoint {
  readonly id = randomUUID();
  constructor(readonly enabled = true, readonly condition?: string, readonly hitCondition?: string, readonly logMessage?: string) {}
}
export class SourceBreakpoint extends Breakpoint {
  constructor(readonly location: Location, enabled = true, condition?: string, hitCondition?: string, logMessage?: string) {
    super(enabled, condition, hitCondition, logMessage);
  }
}
export class FunctionBreakpoint extends Breakpoint {
  constructor(readonly functionName: string, enabled = true, condition?: string, hitCondition?: string, logMessage?: string) {
    super(enabled, condition, hitCondition, logMessage);
  }
}

export type DebugOptions = { env?: Record<string, string>; cwd?: string };
export class DebugAdapterExecutable {
  constructor(readonly command: string, readonly args: string[] = [], readonly options?: DebugOptions) {}
}
export class DebugAdapterServer {
  constructor(readonly port: number, readonly host?: string) {}
}
export class DebugAdapterNamedPipeServer {
  constructor(readonly path: string) {}
}
export type Message = Record<string, unknown>;
interface Inline {
  onDidSendMessage: Event<Message>;
  handleMessage(message: Message): void;
  dispose(): void;
}
export class DebugAdapterInlineImplementation {
  constructor(readonly implementation: Inline) {}
}
export type Descriptor = DebugAdapterExecutable | DebugAdapterServer | DebugAdapterInlineImplementation | DebugAdapterNamedPipeServer;
export type Tracker = {
  onWillStartSession?(): void;
  onWillReceiveMessage?(message: Message): void;
  onDidSendMessage?(message: Message): void;
  onWillStopSession?(): void;
  onError?(error: Error): void;
  onExit?(code?: number, signal?: string): void;
};
