import type { Position, Range, Uri, CancellationToken } from './primitives';

type Location = Position | Range;
type Hits = boolean | number;
export class TestCoverageCount {
  constructor(public covered: number, public total: number) {}
}
export class BranchCoverage {
  constructor(public executed: Hits, public location?: Location, public label?: string) {}
}
export class StatementCoverage {
  constructor(public executed: Hits, public location: Location, public branches: BranchCoverage[] = []) {}
}
export class DeclarationCoverage {
  constructor(public name: string, public executed: Hits, public location: Location) {}
}
export type CoverageDetail = StatementCoverage | DeclarationCoverage;
export type CoverageRun = { name?: string; isPersisted: boolean; token: CancellationToken };
export class FileCoverage {
  constructor(public uri: Uri, public statementCoverage: TestCoverageCount,
    public branchCoverage?: TestCoverageCount, public declarationCoverage?: TestCoverageCount) {}

  static fromDetails(uri: Uri, details: readonly CoverageDetail[]) {
    const statements = new TestCoverageCount(0, 0);
    const branches = new TestCoverageCount(0, 0);
    const declarations = new TestCoverageCount(0, 0);
    const add = (count: TestCoverageCount, value: Hits) => {
      count.total++;
      if (value === true || Number(value) > 0) count.covered++;
    };
    for (const detail of details) {
      if ('name' in detail) add(declarations, detail.executed);
      else {
        add(statements, detail.executed);
        for (const branch of detail.branches ?? []) add(branches, branch.executed);
      }
    }
    return new FileCoverage(uri, statements, branches.total ? branches : undefined, declarations.total ? declarations : undefined);
  }
}
