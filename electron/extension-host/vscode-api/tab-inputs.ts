import type { Uri } from './primitives';

export class TabInputText {
  constructor(readonly uri: Uri) {}
}

export class TabInputTextDiff {
  constructor(readonly original: Uri, readonly modified: Uri) {}
}

export class TabInputCustom {
  constructor(readonly uri: Uri, readonly viewType: string) {}
}

export class TabInputWebview {
  constructor(readonly viewType: string) {}
}

export class TabInputNotebook {
  constructor(readonly uri: Uri, readonly notebookType: string) {}
}

export class TabInputNotebookDiff {
  constructor(readonly original: Uri, readonly modified: Uri, readonly notebookType: string) {}
}

export class TabInputTerminal {}
