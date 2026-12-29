import { useLayoutEffect, useRef } from 'react';
import { useStore } from '../../store';
import type { Tab } from '../../types';
import { Blocks, RotateCw, Save, FileText } from 'lucide-react';
import type { WebBounds, WebPanel } from '../../../electron/extensions/domain/webviews';

function measure(element: HTMLElement): WebBounds | undefined {
  const rect = element.getBoundingClientRect();
  const clip = element.closest('.sidebar-scroll')?.getBoundingClientRect();
  const x = Math.ceil(Math.max(rect.left, clip?.left ?? 0));
  const y = Math.ceil(Math.max(rect.top, clip?.top ?? 0));
  const width = Math.floor(Math.min(rect.right, clip?.right ?? innerWidth)) - x;
  const height = Math.floor(Math.min(rect.bottom, clip?.bottom ?? innerHeight)) - y;
  if (x < 0 || y < 0 || width < 12 || height < 12 || x + width > innerWidth || y + height > innerHeight) return;
  return { x, y, width, height };
}

function obscured(element: HTMLElement, bounds: WebBounds) {
  const { x, y, width, height } = bounds;
  for (const overlay of document.querySelectorAll('.context-menu, .dropdown-menu, dialog[open], [role="alert"], [role="dialog"], [role="menu"]')) {
    if (overlay.contains(element) || element.contains(overlay)) continue;
    const r = overlay.getBoundingClientRect();
    if (r.width && r.height && r.right > x && r.bottom > y && r.left < x + width && r.top < y + height) return true;
  }
  for (const dx of [3, width / 2, width - 3]) {
    for (const dy of [3, height / 2, height - 3]) {
      if (!element.contains(document.elementFromPoint(x + dx, y + dy))) return true;
    }
  }
  return false;
}

export function WebviewSurface({ panel, compact, textTab }: { panel: WebPanel; compact?: boolean; textTab?: Tab }) {
  const slot = useRef<HTMLDivElement>(null);
  const api = window.electronAPI.ext.webviews;
  const key = panel.key;
  useLayoutEffect(() => {
    const element = slot.current;
    if (!element) return;
    let last = '', frame = 0;
    function publish() {
      frame = 0;
      const bounds = measure(element!);
      const covered = !!bounds && obscured(element!, bounds);
      const marker = JSON.stringify([bounds, covered]);
      if (marker === last) return;
      last = marker;
      void api.request({ action: 'layout', key, bounds, covered }).catch(() => {});
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(publish);
    }
    const resize = new ResizeObserver(schedule);
    resize.observe(element);
    // Native views are above the renderer. Temporarily detach them while
    // dialogs and menus occupy the slot, without restarting the extension.
    const changes = new MutationObserver(schedule);
    changes.observe(document.body, { childList: true, attributes: true, subtree: true, attributeFilter: ['class', 'style', 'open'] });
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    window.addEventListener('transitionend', schedule);
    publish();
    return () => {
      changes.disconnect();
      resize.disconnect();
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('transitionend', schedule);
      if (frame) cancelAnimationFrame(frame);
      void api.request({ action: 'layout', key }).catch(() => {});
    };
  }, [key, api]);

  return (
    <section aria-label={panel.title} className="flex h-full w-full min-h-0 min-w-0 flex-col bg-forge-editor">
      {!compact && (
        <div className="flex h-[30px] shrink-0 items-center gap-2 border-b border-forge-border/70 px-3 text-[12px] text-forge-text-dim">
          <Blocks size={13} className="shrink-0 text-forge-accent" />
          <span className="truncate text-forge-text">{panel.editor?.displayName ?? panel.title}</span>
          <span aria-hidden="true">·</span>
          <span className="truncate" title="Extensión responsable de esta vista">{panel.owner}</span>
          {panel.editor?.mode === 'readonly' && <span className="ml-auto shrink-0 text-forge-gold">Solo lectura</span>}
          {textTab && <>
            <span className="ml-auto hidden shrink-0 sm:inline">{textTab.isUnsaved ? 'Sin guardar' : 'Guardado'}</span>
            <button className="forge-toolbar-button" aria-label="Guardar" title="Guardar"
              onClick={() => void useStore.getState().saveFile(textTab.id)}><Save size={14} /></button>
            <button className="forge-toolbar-button shrink-0" aria-label="Volver al editor de texto" title="Volver al editor de texto"
              onClick={() => void api.request({ action: 'close', key })}><FileText size={14} /></button>
          </>}
        </div>
      )}
      <div ref={slot} data-webview={panel.key} tabIndex={0}
        onFocus={() => { void api.request({ action: 'focus', key }); }}
        className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-[12px] text-forge-text-dim">
        {panel.loading && <span role="status">Cargando vista…</span>}
        {panel.error && <>
          <span role="alert">{panel.error}</span>
          <button type="button" className="flex items-center gap-2 rounded border border-forge-border px-3 py-1 hover:text-forge-text"
            onClick={() => { void api.request({ action: 'retry', key }); }}>
            <RotateCw size={12} /> Reintentar
          </button>
        </>}
      </div>
    </section>
  );
}
