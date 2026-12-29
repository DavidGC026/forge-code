import { useSyncExternalStore, type ReactNode } from 'react';
import { productIcons } from '../../extensions/productIcons';
import 'monaco-editor/esm/vs/base/browser/ui/codicons/codicon/codicon.css';
import 'monaco-editor/esm/vs/base/common/codicons.js';
import { getCodiconFontCharacters } from 'monaco-editor/esm/vs/base/common/codiconsUtil.js';

// Monaco normally creates the glyph CSS after opening the first model.
// Workbench contributions can appear much earlier, including offline.
const icons = getCodiconFontCharacters();

export function ProductIcon({ name, fallback = 'symbol-misc', className = '', standard }: {
  name: string; fallback?: string; className?: string; standard?: ReactNode;
}) {
  useSyncExternalStore(productIcons.subscribe, productIcons.snapshot);
  const resolved = productIcons.resolve(name, key => !!icons[key]);
  if (resolved && typeof resolved === 'object') {
    return <span aria-hidden data-product-icon={name} className={'inline-block leading-none shrink-0 ' + className}
      style={{ fontFamily: resolved.family, fontSize: '16px' }}>{resolved.glyph}</span>;
  }
  if (standard) return <>{standard}</>;
  const code = icons[resolved ?? name] ?? icons[fallback] ?? icons.file;
  return <span aria-hidden className={'codicon codicon-forge-glyph shrink-0 ' + className}>
    {String.fromCodePoint(code)}
  </span>;
}
