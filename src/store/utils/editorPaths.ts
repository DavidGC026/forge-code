import type { EditorRevealRequest, OpenFilePathOptions } from '../contract';

export function displayPath(path: string) {
  if (!path.startsWith('ssh://')) return path;
  try { return decodeURI(path); } catch { return path; }
}

export function resourceName(path: string) {
  const last = path.split(/[\\/]/).filter(Boolean).pop() || path;
  if (!path.startsWith('ssh://')) return last;
  try { return decodeURIComponent(last); } catch { return last; }
}

export function joinPath(parent: string, name: string): string {
  if (parent.startsWith('ssh://')) name = encodeURI(name);
  const sep = parent.includes('\\') && !parent.includes('/') ? '\\' : '/';
  return parent.endsWith(sep) ? `${parent}${name}` : `${parent}${sep}${name}`;
}

export function dirname(p: string): string {
  const sep = p.includes('\\') && !p.includes('/') ? '\\' : '/';
  const idx = p.lastIndexOf(sep);
  return idx === -1 ? p : p.substring(0, idx);
}

function isAbsolutePath(p: string): boolean {
  // Workspace providers use absolute URI-like identifiers (for example
  // ssh://host/path). Joining one of these to the workspace root corrupts it.
  return p.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(p) || /^[a-zA-Z][a-zA-Z\d+.-]*:\/\//.test(p);
}

export function resolveWorkspacePath(workspacePath: string, filePath: string): string {
  if (isAbsolutePath(filePath)) return filePath;
  return joinPath(workspacePath, filePath);
}

export function countLines(content: string): number {
  if (!content) return 1;
  return content.split(/\r\n|\r|\n/).length;
}

function indexToEditorPosition(content: string, index: number) {
  const safeIndex = Math.max(0, Math.min(index, content.length));
  let lineNumber = 1;
  let column = 1;
  for (let i = 0; i < safeIndex; i++) {
    const ch = content[i];
    if (ch === '\n') {
      lineNumber++;
      column = 1;
    } else {
      column++;
    }
  }
  return { lineNumber, column };
}

/** Read this right before switching tabs, while the previous editor still
 * exists. Files can take seconds to load over SSH. */
export function keepsFocus(options?: OpenFilePathOptions): boolean {
  return !!options?.preserveFocus && !document.activeElement?.closest('.monaco-editor');
}

export function findTextReveal(
  content: string,
  options?: OpenFilePathOptions,
): EditorRevealRequest['selection'] | undefined {
  if (options?.line && options.line > 0) {
    const lines = content.split('\n');
    const lineNumber = Math.min(options.line, lines.length);
    const lineText = lines[lineNumber - 1] ?? '';
    const end = Math.max(lineNumber, Math.min(options.endLine ?? lineNumber, lines.length));
    const startColumn = Math.min(lineText.length + 1, Math.max(1, options.column ?? 1));
    const maxEnd = lines[end - 1].length + 1;
    if (options.symbolName) {
      const index = lineText.indexOf(options.symbolName, startColumn - 1);
      if (index >= 0 && (lineNumber < end || index + options.symbolName.length < (options.endColumn ?? maxEnd))) {
        return { startLineNumber: lineNumber, startColumn: index + 1,
          endLineNumber: lineNumber, endColumn: index + 1 + options.symbolName.length };
      }
      if (end > lineNumber) return { startLineNumber: lineNumber, startColumn,
        endLineNumber: lineNumber, endColumn: startColumn };
    }
    return {
      startLineNumber: lineNumber,
      startColumn,
      endLineNumber: end,
      endColumn: Math.max(end === lineNumber ? startColumn : 1, Math.min(maxEnd, options.endColumn ?? maxEnd)),
    };
  }

  const startText = options?.startText;
  const endText = options?.endText;
  if (!startText && !endText) return undefined;

  const startIndex = startText ? content.indexOf(startText) : 0;
  if (startIndex < 0) return undefined;

  let endIndex = startText ? startIndex + startText.length : startIndex;
  if (endText) {
    const foundEnd = content.indexOf(endText, endIndex);
    if (foundEnd >= 0) {
      endIndex = foundEnd + endText.length;
    }
  }
  if (options?.selectToEndOfLine) {
    const newlineIndex = content.indexOf('\n', endIndex);
    endIndex = newlineIndex >= 0 ? newlineIndex : content.length;
  }

  const start = indexToEditorPosition(content, startIndex);
  const end = indexToEditorPosition(content, endIndex);
  return {
    startLineNumber: start.lineNumber,
    startColumn: start.column,
    endLineNumber: end.lineNumber,
    endColumn: end.column,
  };
}
/**
 * Tells main which language the user is looking at, so extensions declaring
 * `onLanguage:<id>` activate. Sent on open and on tab switch — VS Code
 * activates on both, and an extension that only woke on open would stay
 * dormant for a file the user already had open when it was installed.
 */
export function notifyActiveLanguage(language: string | undefined | null): void {
  if (!language) return;
  try {
    window.electronAPI?.ext?.notifyLanguage?.(language);
  } catch {
    /* outside Electron there is no host to wake */
  }
}
