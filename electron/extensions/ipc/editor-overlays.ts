import { DiagnosticService } from '../application/diagnostic-service';
import { DecorationService } from '../application/decoration-service';
import type { DecorationChange } from '../domain/decorations';
import { publishSnapshot } from './snapshot';

/** Document events invalidate outdated diagnostics. Presentation ranges
 * stay attached to the editor until replaced or the document is closed. */
export class EditorOverlays {
  private diagnosticFeed = publishSnapshot('ext:diagnostics', () => this.diagnostics.snapshot());
  private decorationFeed = publishSnapshot('ext:decorations', () => this.decorations.snapshot(), 16);
  private diagnostics: DiagnosticService;
  private decorations: DecorationService;
  constructor(version: (uri: string) => number | undefined, authorise: (owner: string, uri: string) => Promise<unknown>) {
    this.diagnostics = new DiagnosticService({
      version: uri => version(uri) ?? null, authorise, changed: () => this.diagnosticFeed.changed(),
    });
    this.decorations = new DecorationService(version, () => this.decorationFeed.changed());
  }

  register() { this.diagnosticFeed.register(); this.decorationFeed.register(); }
  begin(owners: string[]) { this.diagnostics.begin(owners); this.decorations.begin(owners); }
  invalidate(uri: string, closed: boolean) {
    this.diagnostics.invalidate(uri);
    if (closed) this.decorations.close(uri);
  }
  handle(owner: string, method: string, payload: unknown) {
    if (method === 'editors.decorations') return this.decorations.update(owner, payload as DecorationChange);
    return this.diagnostics.publish(owner, payload);
  }
}
