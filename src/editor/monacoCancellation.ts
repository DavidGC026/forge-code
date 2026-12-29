// Monaco 0.55 cancels the word-highlighter timer on restore and dispose
// without consuming its promise. Only accept its own bundled cancellation
// stacks. All extension, loader and IPC errors propagate.
export function isHighlightCancellation(reason: unknown, base: string) {
  if (!(reason instanceof Error) || reason.name !== 'Canceled' || reason.message !== 'Canceled' ||
      !reason.stack || !base) return false;
  const frames = reason.stack.split('\n').slice(1, 7);
  const fromEditor = (line: string) => line.includes(base + '/editor.api-');
  if (!frames[0] || !/\.cancel\s*\(/.test(frames[0])) return false;
  const restored = frames.slice(0, 3).every(fromEditor) &&
    /\.restore\s*\(/.test(frames[1]) && /\.restoreViewState\s*\(/.test(frames[2]);
  const disposed = frames.length === 6 && frames.every(fromEditor) &&
    /\.clear\s*\(/.test(frames[3]) && [1, 4, 5].every(i => /\.dispose\s*\(/.test(frames[i]));
  return restored || disposed;
}
