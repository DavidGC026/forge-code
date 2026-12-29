import { themeState, type ThemeKind, type ThemeState } from '../../extensions/domain/color-theme';
import { EventEmitter } from './primitives';

export class HostTheme {
  private state: ThemeState;
  private value: Readonly<{ kind: ThemeKind }>;
  private events = new EventEmitter<Readonly<{ kind: ThemeKind }>>();
  constructor(initial?: ThemeState) {
    this.state = themeState(initial);
    this.value = Object.freeze({ kind: this.state.kind });
  }

  get current() { return this.value; }
  get onChange() { return this.events.event; }
  change(next: unknown) {
    const state = themeState(next);
    if (state.id === this.state.id && state.kind === this.state.kind) return;
    this.state = state;
    this.value = Object.freeze({ kind: state.kind });
    this.events.fire(this.value);
  }
  dispose() { this.events.dispose(); }
}
