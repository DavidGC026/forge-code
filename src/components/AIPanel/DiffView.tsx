import { useMemo } from 'react';
import { diffLines } from 'diff';
import { Check, GitCompare, X } from 'lucide-react';
import { useStore } from '../../store';
import Modal from '../ui/Modal';

type Row = { type: 'add' | 'del' | 'eq'; text: string; old?: number; next?: number };

function changes(before: string, after: string) {
  if (before.length + after.length > 220_000) return;
  const diff = diffLines(before, after, { timeout: 100, maxEditLength: 2000 });
  if (!diff) return;
  const rows: Row[] = [];
  let old = 1, next = 1;
  for (const part of diff) {
    const lines = part.value.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    if (lines.length + rows.length > 3000) return;
    for (const text of lines) {
      if (part.added) rows.push({ type: 'add', text, next: next++ });
      else if (part.removed) rows.push({ type: 'del', text, old: old++ });
      else rows.push({ type: 'eq', text, old: old++, next: next++ });
    }
  }
  return { rows, additions: rows.filter(r => r.type === 'add').length, deletions: rows.filter(r => r.type === 'del').length };
}

const numberStyle = 'w-12 select-none border-r border-forge-border px-2 text-right align-top text-forge-text-dim';

export default function DiffView() {
  const pending = useStore(state => state.aiPendingDiff);
  const answer = useStore(state => state.aiPendingDiffResolver);
  const review = useMemo(() => pending && changes(pending.before, pending.after), [pending]);
  if (!pending) return null;
  const reject = () => answer?.(false);
  return (
    <Modal title={pending.creating ? 'Revisar archivo nuevo' : 'Revisar cambios'}
      icon={<GitCompare size={16} className="text-forge-accent" />} onClose={reject} widthClass="w-[min(880px,92vw)]"
      footer={<>
        <button onClick={reject} className="flex items-center gap-1.5 rounded border border-forge-border px-3 py-1.5 text-xs hover:bg-forge-wash/5">
          <X size={14} /> Rechazar
        </button>
        <button onClick={() => answer?.(true)} className="flex items-center gap-1.5 rounded-full bg-forge-accent px-3 py-1.5 text-xs font-semibold text-forge-ink hover:bg-forge-wash">
          <Check size={14} /> {pending.creating ? 'Crear archivo' : 'Aceptar y guardar'}
        </button>
      </>}>
      <div className="flex items-center gap-3 text-xs">
        <bdi dir="ltr" className="min-w-0 flex-1 break-all font-mono text-forge-text-strong">{pending.relPath}</bdi>
        {review && <><span className="text-forge-success">+{review.additions}</span><span className="text-forge-danger">−{review.deletions}</span></>}
      </div>
      {review ? <div className="overflow-auto rounded border border-forge-border bg-black/15 font-mono text-xs leading-5">
        <table className="w-full table-fixed border-collapse">
          <tbody>
            {review.rows.map((row, i) => (
              <tr key={i} className={row.type === 'add' ? 'bg-forge-success/10 text-forge-success' : row.type === 'del' ? 'bg-forge-danger/10 text-forge-danger' : ''}>
                <td className={numberStyle}>{row.old}</td>
                <td className={numberStyle}>{row.next}</td>
                <td className="whitespace-pre-wrap break-all px-2">
                  <span className="mr-2 select-none opacity-70">{row.type === 'add' ? '+' : row.type === 'del' ? '−' : ' '}</span>
                  {row.text || ' '}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!pending.after.length && <p className="p-3 font-sans text-forge-warning">Se guardará un archivo vacío.</p>}
      </div> : <div className="space-y-2 text-xs">
        {!pending.creating && <><strong>Contenido actual</strong>
          <pre className="max-h-48 overflow-auto bg-black/20 p-2 text-forge-danger">{pending.before}</pre></>}
        <strong>Propuesta completa</strong>
        <pre className="max-h-64 overflow-auto bg-black/20 p-2 text-forge-success">{pending.after}</pre>
      </div>}
    </Modal>
  );
}
