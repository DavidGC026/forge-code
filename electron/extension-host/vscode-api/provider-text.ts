import { MarkdownString } from './language-types';
import { span } from './spans';
import { serializeEdit, type TextEdit } from './workspace-edit';

export function text(value: unknown, length = 2048) {
  return typeof value === 'string' ? value.slice(0, length) : undefined;
}

export function markdown(value: unknown): string | undefined {
  const body = value as { value?: string; language?: string } | null;
  if (typeof body?.language === 'string' && typeof body.value === 'string') {
    return new MarkdownString().appendCodeblock(body.value.slice(0, 32_768), body.language.slice(0, 32)).value;
  }
  // Links never receive command privileges. Images would perform network
  // requests merely by hovering; show the alt text instead.
  return text(typeof value === 'string' ? value : body?.value, 32_768)?.replace(/!\[/g, '[');
}

export function edits(value: unknown) {
  if (!Array.isArray(value) || value.length > 10_000) return null;
  const results = [];
  let size = 0;
  for (const edit of value as TextEdit[]) {
    if (typeof edit?.newText !== 'string' || !span(edit.range)) return null;
    size += edit.newText.length;
    if (size > 3 * 1024 * 1024) return null;
    results.push(serializeEdit(edit));
  }
  return results;
}
