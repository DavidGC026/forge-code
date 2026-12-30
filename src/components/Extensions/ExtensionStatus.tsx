import { ProductIcon } from './ProductIcon';
import { useState } from 'react';
import {
  AlertTriangle, Bell, Check, CheckCheck, CheckCircle, XCircle, Code2, File, Folder,
  GitBranch, Info, Loader2, RefreshCw, Settings, Sparkles, Terminal, X, type LucideIcon,
} from 'lucide-react';
import type { UiStatus } from '../../../electron/extensions/domain/workbench-ui';
import { submit, useExtensionUi } from '../../extensions/uiStore';

const icons: Record<string, LucideIcon> = {
  check: Check, 'check-all': CheckCheck, 'pass-filled': CheckCircle, pass: CheckCircle, error: XCircle, warning: AlertTriangle,
  info: Info, loading: Loader2, sync: RefreshCw, gear: Settings, 'git-branch': GitBranch, bell: Bell,
  terminal: Terminal, file: File, folder: Folder, code: Code2, sparkles: Sparkles, close: X, x: X,
};

const token = /\$\(([a-z0-9-]+)(~spin)?\)/g;
export function Label({ text }: { text: string }) {
  const result = [];
  let last = 0;
  for (const match of text.matchAll(token)) {
    const Icon = Object.prototype.hasOwnProperty.call(icons, match[1]) ? icons[match[1]] : undefined;
    result.push(text.slice(last, match.index));
    const classes = 'inline-block align-[-2px] ' + (match[2] ? 'animate-spin' : '');
    result.push(<ProductIcon key={match.index} name={match[1]} className={classes}
      standard={Icon && <Icon aria-hidden size={12} className={classes} />} />);
    last = match.index + match[0].length;
  }
  result.push(text.slice(last));
  return <span className="block truncate">{result}</span>;
}

function style(item: UiStatus) {
  if (item.background === 'statusBarItem.errorBackground') return { color: '#fff', backgroundColor: '#98142E' };
  if (item.background === 'statusBarItem.warningBackground') return { color: '#fff', backgroundColor: '#805421' };
  if (item.color && /^#[0-9a-f]{3,8}$/i.test(item.color)) return { color: item.color };
  if (item.color === 'errorForeground') return { color: '#FF8896' };
  if (item.color === 'editorWarning.foreground') return { color: '#FFCA70' };
}

function Status({ item }: { item: UiStatus }) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const label = item.accessibility || item.label.replace(token, ' ').trim() || item.title || item.itemId;
  const help = [failed && 'No se pudo ejecutar el comando', item.tooltip || item.title || label, item.owner]
    .filter(Boolean).join('\n');
  const props = { style: style(item), title: help, 'aria-label': label, 'data-extension': item.owner };
  const base = 'max-w-[165px] min-w-0 h-full px-1.5 flex items-center text-forge-text-dim';
  if (!item.actionable) return <span {...props} className={base}><Label text={item.label} /></span>;
  return <button type="button" {...props} disabled={pending} onClick={async () => {
    setPending(true);
    const result = await submit({ key: item.key, action: 'run', stamp: item.stamp });
    setFailed(!result.ok);
    setPending(false);
  }} className={base + ' hover:bg-forge-wash/[0.06] hover:text-forge-text-strong focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 disabled:opacity-70'}>
    {failed && <AlertTriangle size={12} className="mr-1 shrink-0 text-forge-gold" />}
    <Label text={item.label} />
  </button>;
}

export default function ExtensionStatus({ right = false }: { right?: boolean }) {
  const items = useExtensionUi(state => state.status).filter(item => !item.language && item.right === right && item.label);
  if (!items.length) return null;
  return <div className="flex h-full min-w-0 items-center overflow-hidden">
    {items.map(item => <Status key={item.key} item={item} />)}
  </div>;
}
