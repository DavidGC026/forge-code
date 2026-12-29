import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Clipboard, KeyRound, ListFilter, Loader2, X } from 'lucide-react';
import { UI_INPUT_LIMIT, type InputRequest, type UiPrompt, type UiReply } from '../../../electron/extensions/domain/workbench-ui';
import { submit, useExtensionUi, watchExtensionUi } from '../../extensions/uiStore';
import QuickPick from './QuickPick';
import { QuickButtons, quickAction } from './QuickButtons';

function InputBox({ id, question: q }: { id: number; question: InputRequest }) {
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(q.value);
  const [validation, setHint] = useState<UiReply>();
  const quick = q.quick;
  const hint = quick ? { ok: quick.validation?.severity !== 3, ...quick.validation } : validation;
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  useLayoutEffect(() => {
    if (quick) setValue(quick.value);
  }, [id, quick?.valueRevision]);
  useLayoutEffect(() => {
    const [start, end] = q.selection ?? [0, q.value.length];
    input.current?.setSelectionRange(start, end);
  }, [id, quick?.valueRevision]);
  useEffect(() => {
    if (!q.validate || busy) return;
    const ticket = ++generation.current;
    const timer = setTimeout(() => {
      void submit({ key: id, action: 'validate', value }).then(result => {
        if (ticket === generation.current) setHint(result);
      });
    }, 180);
    return () => { clearTimeout(timer); generation.current++; };
  }, [id, value, q.validate, busy]);
  const save = async () => {
    if (busy) return;
    if (quick) {
      if (hint?.ok !== false) quickAction(id, quick, { kind: 'accept', indices: [] });
      return;
    }
    setBusy(true);
    generation.current++;
    const result = await submit({ key: id, action: 'input', value });
    if (!result.ok) {
      setHint(result);
      setBusy(false);
      input.current?.focus();
    }
  };
  return (
    <form onSubmit={e => { e.preventDefault(); void save(); }} autoComplete="off">
      {q.prompt && <label htmlFor="extension-input" className="mb-2 block text-xs break-words">{q.prompt}</label>}
      <input id="extension-input" autoFocus ref={input} type={q.password ? 'password' : 'text'}
        aria-label={q.prompt || q.placeholder || 'Valor'} aria-invalid={hint?.ok === false} aria-describedby="extension-validation"
        autoComplete={q.password ? 'new-password' : 'off'} spellCheck={false}
        placeholder={q.placeholder} className="forge-input w-full h-9"
        value={value} readOnly={busy || quick?.enabled === false} maxLength={UI_INPUT_LIMIT} onChange={e => {
          generation.current++;
          setHint(undefined);
          setValue(e.target.value);
          if (quick) quickAction(id, quick, { kind: 'value', value: e.target.value });
        }} />
      <div className="flex items-center gap-3 pt-2">
        <p id="extension-validation" aria-live="polite"
          className={`flex-1 text-xs break-words ${hint?.ok === false ? 'text-rose-300' : hint?.severity === 2 ? 'text-forge-gold' : 'text-forge-text-dim'}`}>
          {hint?.message || (q.password ? 'La extensión recibirá el valor que escribas.' : '')}
        </p>
        <button className="forge-primary-button" disabled={busy || quick?.enabled === false || (quick && hint?.ok === false)} type="submit">
          {busy && <Loader2 size={13} className="animate-spin" />} Aceptar
        </button>
      </div>
    </form>
  );
}

function ExtensionPrompt({ item }: { item: UiPrompt }) {
  const { key, question: q, owner } = item;
  const cancel = () => void submit({ key, action: 'cancel' });
  const quick = q.type === 'permission' ? undefined : q.quick;
  useEffect(() => {
    if (!quick || quick.ignoreFocusOut) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest('#extension-question')) cancel();
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('blur', cancel);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('blur', cancel);
    };
  }, [key, !!quick, quick?.ignoreFocusOut]);
  const Icon = q.type === 'permission' ? Clipboard : q.type === 'pick' ? ListFilter : KeyRound;
  const title = q.type === 'permission' ? 'Permiso para usar el portapapeles' :
    q.title || (q.type === 'input' ? 'Escribe un valor' : 'Elige una opción');
  const [previous] = useState(() => document.activeElement);
  useLayoutEffect(() => () => {
    if (previous instanceof HTMLElement && previous.isConnected &&
        (document.activeElement === document.body || document.activeElement?.closest('#extension-question'))) {
      previous.focus({ preventScroll: true });
    }
  }, [previous]);

  return (
    <section role="dialog" id="extension-question" aria-labelledby="extension-title" aria-describedby="extension-owner"
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); cancel(); }
      }}
      className="fixed left-1/2 -translate-x-1/2 top-10 z-[80] w-[520px] max-w-[calc(100vw-2rem)] max-h-[80vh] overflow-y-auto
        rounded-lg border border-forge-border bg-forge-editor shadow-2xl shadow-black/50 px-3 pb-3">
      <header className="flex items-start py-3 gap-2.5">
        <Icon className="text-forge-gold mt-0.5 shrink-0" size={16} aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 id="extension-title" className="font-semibold text-forge-text-strong break-words">{title}
            {quick?.step && <span className="ml-2 text-xs font-normal text-forge-gold">
              {quick.step}{quick.totalSteps ? ' de ' + quick.totalSteps : ''}</span>}
          </h2>
          <p id="extension-owner" className="font-mono text-[11px] text-forge-text-dim break-all mt-0.5">{owner}</p>
        </div>
        {quick && <QuickButtons id={key} state={quick} />}
        <button type="button" aria-label="Descartar" title="Descartar (Esc)" onClick={cancel} className="forge-toolbar-button"><X size={15} /></button>
      </header>
      {q.type === 'permission' && (
        <>
          <p className="mb-4 text-[13px]">{q.operation === 'read'
            ? 'La extensión quiere leer el texto que copiaste. Puede contener datos privados.'
            : 'La extensión quiere reemplazar el texto que copiaste.'}</p>
          <div className="flex gap-2 justify-end">
            <button autoFocus className="forge-secondary-button" onClick={cancel}>Denegar</button>
            <button className="forge-primary-button" onClick={() => void submit({ action: 'allow', key })}>Permitir una vez</button>
          </div>
        </>
      )}
      {q.type === 'input' && <InputBox id={key} question={q} />}
      {q.type === 'pick' && <QuickPick id={key} question={q} />}
    </section>
  );
}

export default function ExtensionUi() {
  useEffect(watchExtensionUi, []);
  const prompt = useExtensionUi(s => s.prompts[0]);
  const progress = useExtensionUi(s => s.progress);
  return (
    <>
      {prompt && <ExtensionPrompt item={prompt} key={prompt.key} />}
      {!!progress.length && (
        <div className="fixed bottom-8 right-4 z-40 w-[350px] max-w-[calc(100vw-2rem)] max-h-[34vh] overflow-auto flex flex-col gap-2">
          {progress.map(item => (
            <div key={item.key} className="rounded-md border border-forge-border bg-forge-editor shadow-xl p-3">
              <div className="flex gap-2 items-center">
                <Loader2 size={15} className="motion-safe:animate-spin text-forge-accent shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-medium truncate">{item.title || item.owner}</p>
                  {item.title && <p className="text-[11px] text-forge-text-dim truncate">{item.owner}</p>}
                </div>
                {item.cancellable && <button className="text-xs text-forge-gold" disabled={item.cancelling}
                  onClick={() => void submit({ action: 'cancel', key: item.key })}>{item.cancelling ? 'Cancelando…' : 'Cancelar'}</button>}
              </div>
              {item.message && <p className="mt-2 text-xs break-words">{item.message}</p>}
              {item.percent !== undefined && <progress className="h-1 w-full accent-forge-accent" max={100}
                value={item.percent} aria-label={item.title || item.owner} />}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
