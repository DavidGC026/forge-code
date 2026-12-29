import 'monaco-editor/esm/vs/base/browser/ui/codicons/codicon/codicon.css';
import 'monaco-editor/esm/vs/base/common/codicons.js';
import { getCodiconFontCharacters } from 'monaco-editor/esm/vs/base/common/codiconsUtil.js';

// Monaco normally creates the glyph CSS after opening the first model.
// Workbench contributions can appear much earlier, including offline.
const icons = getCodiconFontCharacters();

export function ProductIcon({ name, fallback = 'symbol-misc', className = '' }: {
  name: string; fallback?: string; className?: string;
}) {
  const code = icons[name] ?? icons[fallback] ?? icons.file;
  return <span aria-hidden className={'codicon codicon-forge-glyph shrink-0 ' + className}>
    {String.fromCodePoint(code)}
  </span>;
}
