import { useLayoutEffect, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Search } from 'lucide-react';
import { UI_INPUT_LIMIT, type PickRequest } from '../../../electron/extensions/domain/workbench-ui';
import { filterChoices } from '../../extensions/filterChoices';
import { QuickButtons, quickAction } from './QuickButtons';
import { submit } from '../../extensions/uiStore';

export default function QuickPick({ id, question: q }: { id: number; question: PickRequest }) {
  const quick = q.quick;
  const [query, setQuery] = useState(quick?.value ?? '');
  const [cursor, setCursor] = useState(0);
  const [checked, setChecked] = useState(() => new Set(q.items.flatMap((item, i) => item.picked && !item.separator ? [i] : [])));
  const { rows, selectable } = useMemo(() => filterChoices(q, query), [q, query]);
  const index = selectable[cursor];
  const selectedKey = quick?.selected?.join(',');
  useLayoutEffect(() => {
    if (quick) setQuery(quick.value);
  }, [id, quick?.valueRevision]);
  useLayoutEffect(() => {
    if (quick) setChecked(new Set(quick.selected));
  }, [id, quick?.stamp, selectedKey]);
  useLayoutEffect(() => {
    if (!quick) return;
    const current = quick.active === undefined ? -1 : selectable.indexOf(quick.active);
    if (current >= 0) setCursor(current);
    else if (!quick.keepScrollPosition || cursor >= selectable.length) setCursor(0);
  }, [id, quick?.stamp, quick?.active]);
  const list = useRef<HTMLDivElement>(null);
  const rowId = (i: number) => 'extension-item-' + id + '-' + i;
  const choose = (indices: number[]) => {
    if (quick) quickAction(id, quick, { kind: 'accept', indices });
    else void submit({ key: id, action: 'pick', indices });
  };
  const confirm = () => {
    if (q.many) choose([...checked].sort((a, b) => a - b));
    else if (index !== undefined) choose([index]);
  };
  function toggle(item: number) {
    if (!q.many) { choose([item]); return; }
    const after = new Set(checked);
    if (after.has(item)) after.delete(item);
    else after.add(item);
    setChecked(after);
    if (quick) quickAction(id, quick, { kind: 'selection', indices: [...after] });
  }
  useEffect(() => {
    if (quick && (index !== undefined || quick.active !== undefined)) {
      quickAction(id, quick, { kind: 'active', index });
    }
    if (index === undefined) return;
    list.current?.querySelector('[data-current]')?.scrollIntoView({ block: 'nearest' });
    if (!quick && q.trackFocus) void submit({ action: 'focus', key: id, index });
  }, [index, id, q.trackFocus, quick?.stamp]);

  return (
    <>
      <div className="relative">
        <Search aria-hidden size={15} className="absolute top-2.5 left-3 text-forge-text-dim" />
        <input autoFocus role="combobox" aria-expanded aria-label={q.placeholder || 'Filtrar opciones'}
          aria-controls={'choices-' + id} aria-activedescendant={index === undefined ? undefined : rowId(index)}
          className="forge-input w-full h-9 !pl-9" autoComplete="off" spellCheck={false}
          placeholder={q.placeholder || 'Filtrar opciones'} value={query}
          readOnly={quick?.enabled === false} maxLength={UI_INPUT_LIMIT}
          onChange={e => {
            setQuery(e.target.value);
            setCursor(0);
            if (quick) quickAction(id, quick, { kind: 'value', value: e.target.value });
          }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || quick?.enabled === false) return;
            const count = selectable.length;
            if (e.key === 'Enter') { e.preventDefault(); confirm(); }
            if (!count) return;
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              setCursor((cursor + (e.key === 'ArrowUp' ? -1 : 1) + count) % count);
              e.preventDefault();
            }
            if (q.many && e.key === ' ' && (e.ctrlKey || !query)) {
              e.preventDefault();
              toggle(index);
            }
          }}
        />
      </div>
      <div ref={list} id={'choices-' + id} role="listbox" aria-multiselectable={q.many}
        className="mt-2 max-h-[46vh] overflow-auto text-[13px]">
        {!rows.length && <p className="py-4 text-center text-forge-text-dim">Sin coincidencias</p>}
        {rows.map(i => {
          const item = q.items[i];
          if (item.separator) return <div role="presentation" key={i}
            className="forge-section-label mt-2 mb-1 border-t border-forge-border px-2 pt-2">{item.label}</div>;
          return (
            <div key={i} id={rowId(i)} role="option" aria-selected={q.many ? checked.has(i) : i === index}
              data-current={index === i ? '' : undefined}
              onMouseDown={e => e.preventDefault()}
              aria-disabled={quick?.enabled === false}
              onClick={() => {
                if (quick?.enabled === false) return;
                setCursor(selectable.indexOf(i));
                if (quick && i !== index) quickAction(id, quick, { kind: 'active', index: i });
                toggle(i);
              }}
              className={`flex items-start gap-2 rounded px-2.5 py-1.5 cursor-pointer ${i === index ? 'bg-forge-accent/20 text-white' : 'hover:bg-white/5'}`}>
              {q.many && <span className="mt-0.5 h-4 w-4 shrink-0 rounded border border-forge-text-dim/60 text-forge-accent">
                {checked.has(i) && <Check size={14} strokeWidth={3} />}</span>}
              <div className="min-w-0 flex-1">
                <div className="flex gap-2 items-baseline"><span className="truncate">{item.label}</span>
                  {item.description && <span className="truncate text-xs text-forge-text-dim">{item.description}</span>}</div>
                {item.detail && <p className="text-xs text-forge-text-dim break-words">{item.detail}</p>}
              </div>
              {quick && item.buttons && <QuickButtons id={id} state={quick} buttons={item.buttons} item={i} />}
            </div>
          );
        })}
      </div>
      {q.many && <div className="flex gap-2 items-center justify-end border-t border-forge-border mt-2 pt-2">
        <span className="text-xs text-forge-text-dim mr-auto">{checked.size} seleccionadas</span>
        <button className="forge-primary-button" disabled={quick?.enabled === false} onClick={confirm}>Aceptar</button>
      </div>}
    </>
  );
}
