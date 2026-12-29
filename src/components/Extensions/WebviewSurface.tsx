import { useSurfaceBounds } from './useSurfaceBounds';
import { useStore } from '../../store';
import type { Tab } from '../../types';
import { Blocks, RotateCw, Save, FileText } from 'lucide-react';
import type { WebPanel } from '../../../electron/extensions/domain/webviews';

export function WebviewSurface({ panel, compact, textTab }: { panel: WebPanel; compact?: boolean; textTab?: Tab }) {
  const api = window.electronAPI.ext.webviews;
  const key = panel.key;
  const slot = useSurfaceBounds('panel-' + key, (bounds, covered) => {
    void api.request({ action: 'layout', key, bounds, covered }).catch(() => {});
  });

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
