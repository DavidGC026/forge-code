import type { PseudoTerminal } from '../terminals';
import type { Uri } from './primitives';

export const TaskScope = Object.freeze({ Global: 1, Workspace: 2 });
export const TaskRevealKind = Object.freeze({ Always: 1, Silent: 2, Never: 3 });
export const TaskPanelKind = Object.freeze({ Shared: 1, Dedicated: 2, New: 3 });
export const ShellQuoting = Object.freeze({ Escape: 1, Strong: 2, Weak: 3 });

export class TaskGroup {
  static readonly Clean = new TaskGroup('clean');
  static readonly Build = new TaskGroup('build');
  static readonly Rebuild = new TaskGroup('rebuild');
  static readonly Test = new TaskGroup('test');
  private constructor(readonly id: string, readonly isDefault?: boolean) {}
}

export type Definition = { type: string; [key: string]: unknown };
type Scope = number | { uri: Uri; name: string; index: number };
type ProcessOptions = { cwd?: string; env?: Record<string, string> };
type ShellOptions = ProcessOptions & { executable?: string; shellArgs?: string[] };
export type Argument = string | { value: string; quoting: number };

export class ProcessExecution {
  args: string[];
  options?: ProcessOptions;
  constructor(public process: string, args?: string[] | ProcessOptions, options?: ProcessOptions) {
    this.args = Array.isArray(args) ? args.slice() : [];
    this.options = args && !Array.isArray(args) ? args : options;
  }
}

export class ShellExecution {
  commandLine?: string;
  command: Argument;
  args: Argument[];
  options?: ShellOptions;
  constructor(command: Argument, args?: Argument[] | ShellOptions, options?: ShellOptions) {
    this.command = command;
    this.args = Array.isArray(args) ? args.slice() : [];
    this.options = args && !Array.isArray(args) ? args : options;
    if (!Array.isArray(args) && typeof command === 'string') this.commandLine = command;
  }
}

export class CustomExecution {
  constructor(readonly callback: (definition: Definition) => PromiseLike<PseudoTerminal>) {}
}
export type Execution = ProcessExecution | ShellExecution | CustomExecution;
type Matchers = string | string[];

export class Task {
  readonly scope?: Scope;
  name: string;
  source: string;
  execution?: Execution;
  detail?: string;
  isBackground = false;
  group?: TaskGroup;
  presentationOptions: { reveal?: number; focus?: boolean; close?: boolean; echo?: boolean } = {};
  problemMatchers: string[];
  runOptions = {};
  constructor(public definition: Definition, scope: Scope | string, name: string,
    source?: string | Execution, execution?: Execution | Matchers, matchers?: Matchers) {
    if (typeof scope === 'string') {
      this.name = scope;
      this.source = name;
      this.execution = source as Execution | undefined;
      matchers = execution as Matchers | undefined;
    } else {
      this.scope = scope;
      this.name = name;
      this.source = source as string;
      this.execution = execution as Execution | undefined;
    }
    this.problemMatchers = typeof matchers === 'string' ? [matchers] : matchers?.slice() ?? [];
  }
}
