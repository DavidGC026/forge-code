import { coverageFiles, type CoverageFile, type CoverageReport } from './test-coverage';
import type { Span } from './diagnostics';

export const testLimits = {
  controllers: 32, items: 1500, depth: 32, profiles: 24, messages: 8, output: 65536, content: 512 * 1024,
};
export type TestState = 'idle' | 'queued' | 'running' | 'skipped' | 'passed' | 'failed' | 'errored' | 'cancelled';
export type TestTarget = Span & { path: string; coverage?: CoverageReport };
export type TestResultMessage = { text: string; expected?: string; actual?: string };
export type TestNode = {
  key: number; parent?: number; label: string; detail?: string; error?: string;
  tags: string[]; source: boolean; expandable: boolean; busy: boolean;
  state: TestState; messages: TestResultMessage[]; duration?: number;
};
export type TestProfile = { key: number; label: string; kind: number; continuous: boolean; preferred: boolean; tag?: string; configure: boolean };
export type Controller = {
  key: number; owner: string; label: string; resolved: boolean; refresh: boolean;
  busy: boolean; running: boolean; watching?: number; output: string; error?: string;
  coverage?: CoverageFile[]; coverageTruncated?: boolean;
  profiles: TestProfile[]; items: TestNode[]; truncated: boolean;
};
export type TestUpdate = { handle: number; revision: number; data?: Omit<Controller, 'key' | 'owner'> };
export type TestSnapshot = { revision: number; controllers: Controller[] };
export type TestAction =
  | { action: 'refresh' | 'cancel' | 'clear' }
  | { action: 'resolve' | 'open'; item: number }
  | { action: 'coverage'; file: number }
  | { action: 'configure'; profile: number }
  | { action: 'run'; item?: number; profile: number; continuous?: boolean };
export type TestRequest = { controller: number } & TestAction;
export type TestApi = {
  snapshot(): Promise<TestSnapshot>;
  onChange(callback: (snapshot: TestSnapshot) => void): { dispose(): void };
  request(query: TestRequest): Promise<boolean | TestTarget>;
};
export function testText(value: unknown, limit = 256) {
  return typeof value === 'string' ? value.slice(0, limit).replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim() : '';
}
export function testOutput(value: unknown, limit: number = testLimits.output) {
  return typeof value === 'string' ? value.slice(-limit).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Cf}]/gu, '') : '';
}
export function validKey(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0;
}

export function readTestView(input: TestUpdate['data']): TestUpdate['data'] {
  if (!input || !Array.isArray(input.items) || !Array.isArray(input.profiles) ||
      input.items.length > testLimits.items || input.profiles.length > testLimits.profiles) return;
  const profiles: TestProfile[] = [];
  const items: TestNode[] = [];
  const keys = new Map<number, number>();
  const profileKeys = new Set<number>();
  for (const profile of input.profiles) {
    const label = testText(profile?.label);
    if (!label || !validKey(profile.key) || profileKeys.has(profile.key) || ![1, 2, 3].includes(profile.kind)) return;
    profileKeys.add(profile.key);
    profiles.push({ key: profile.key, label, continuous: profile.continuous === true, preferred: !!profile.preferred, kind: profile.kind,
      tag: testText(profile.tag), configure: !!profile.configure });
  }
  let size = 0;
  for (const node of input.items) {
    const label = testText(node?.label);
    if (!label || !validKey(node.key) || keys.has(node.key) || !Array.isArray(node.tags) ||
        !Array.isArray(node.messages) ||
        !['idle', 'queued', 'running', 'skipped', 'passed', 'failed', 'errored', 'cancelled'].includes(node.state)) return;
    const depth = node.parent === undefined ? 0 : (keys.get(node.parent) ?? Infinity) + 1;
    if (depth > testLimits.depth) return;
    keys.set(node.key, depth);
    const messages = node.messages.slice(0, testLimits.messages).map((msg: TestResultMessage) => ({
      text: testOutput(msg?.text, 4096),
      expected: typeof msg?.expected === 'string' ? testOutput(msg.expected, 4096) : undefined,
      actual: typeof msg?.actual === 'string' ? testOutput(msg.actual, 4096) : undefined,
    }));
    const value: TestNode = {
      key: node.key, parent: node.parent, label, detail: testText(node.detail, 512),
      tags: node.tags.slice(0, 16).map((tag: string) => testText(tag, 128)).filter(Boolean),
      source: !!node.source, expandable: !!node.expandable, busy: !!node.busy,
      error: testText(node.error, 1024), messages, state: node.state,
      duration: Number.isFinite(node.duration) && node.duration! >= 0 ? node.duration : undefined,
    };
    size += JSON.stringify(value).length;
    if (size > testLimits.content) return;
    items.push(value);
  }
  const label = testText(input.label);
  if (!label) return;
  const watching = input.running === true && profiles.some(p => p.key === input.watching && p.continuous)
    ? input.watching : undefined;
  return { label, items, profiles, watching, coverageTruncated: input.coverageTruncated === true,
    coverage: coverageFiles(input.coverage), resolved: !!input.resolved, refresh: !!input.refresh, running: !!input.running,
    busy: !!input.busy, output: testOutput(input.output), error: testText(input.error, 1024), truncated: !!input.truncated };
}
