import type { CoverageDetail, CoverageRun, FileCoverage } from './test-coverage';
export { FileCoverage, TestCoverageCount, StatementCoverage, BranchCoverage, DeclarationCoverage } from './test-coverage';
import type { Location } from './diagnostics';
import type { CancellationToken, Range, Uri } from './primitives';

export const TestRunProfileKind = Object.freeze({ Run: 1, Debug: 2, Coverage: 3 });
type Text = string | { value: string };
export class TestTag { constructor(readonly id: string) {} }
export class TestMessage {
  expectedOutput?: string;
  actualOutput?: string;
  location?: Location;
  contextValue?: string;
  constructor(public message: Text) {}
  static diff(message: Text, expected: string, actual: string) {
    return Object.assign(new TestMessage(message), { expectedOutput: expected, actualOutput: actual });
  }
}

export interface TestItem {
  readonly id: string; readonly uri?: Uri; readonly parent?: TestItem; readonly children: TestItems;
  tags: readonly TestTag[]; canResolveChildren: boolean; busy: boolean; label: string;
  description?: string; sortText?: string; range?: Range; error?: Text;
}
export interface TestItems extends Iterable<[string, TestItem]> {
  readonly size: number;
  get(id: string): TestItem | undefined;
  add(item: TestItem): void;
  delete(id: string): void;
  replace(items: readonly TestItem[]): void;
  forEach(callback: (item: TestItem, group: TestItems) => unknown, thisArg?: unknown): void;
}
export interface RunProfile {
  label: string; readonly kind: number; isDefault: boolean; supportsContinuousRun: boolean;
  tag?: TestTag; configureHandler?: () => void;
  loadDetailedCoverage?(run: CoverageRun, file: FileCoverage, token: CancellationToken):
    readonly CoverageDetail[] | PromiseLike<readonly CoverageDetail[]>;
  runHandler(request: TestRunRequest, token: CancellationToken): void | PromiseLike<void>;
  dispose(): void;
}
export class TestRunRequest {
  constructor(readonly include?: readonly TestItem[], readonly exclude?: readonly TestItem[],
    readonly profile?: RunProfile, readonly continuous?: boolean) {}
}
