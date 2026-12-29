import { useEffect, useState } from 'react';
import type { TreeViewInfo } from '../../../electron/extensions/domain/trees';
import { useWebSidebars } from '../../extensions/webviews';
import { WebviewSurface } from './WebviewSurface';
import { ViewHeader } from './ViewHeader';

export function WebviewSection({ view, standalone }: { view: TreeViewInfo; standalone: boolean }) {
  const panel = useWebSidebars(state => state.panels.find(item => item.type === view.id && item.owner === view.owner));
  const [opened, setOpened] = useState(!view.visibility || !!panel?.reveal);
  const [failed, setFailed] = useState(false);
  const [wasOpen, remember] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (panel) remember(true);
    else if (wasOpen) setFailed(true);
    if (panel?.reveal) setOpened(true);
  }, [panel?.reveal, wasOpen]);

  useEffect(() => {
    if (!opened) return;
    let active = true;
    setFailed(false);
    void window.electronAPI.ext.webviews.resolve(view.owner, view.id).then(ok => {
      if (active && !ok) setFailed(true);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [opened, view.id, view.owner, attempt]);

  return (
    <section className={'flex flex-col border-t border-forge-border/60 text-[12px] text-forge-text ' +
      (standalone && opened ? 'h-[calc(100%-42px)]' : '')}>
      <ViewHeader opened={opened} toggle={() => setOpened(value => !value)}
        view={{ ...view, title: panel?.title, description: panel?.description, badge: panel?.badge }} />
      {opened && (
        <div className={standalone ? 'min-h-[90px] flex-1' : 'h-[min(240px,26vh)]'}>
          {panel ? <WebviewSurface key={panel.key} panel={panel} compact /> :
            <div className="px-4 py-2 text-forge-text-dim">
              {failed ? <>
                <p role="alert">La extensión no pudo abrir esta vista.</p>
                <button type="button" className="mt-2 text-forge-accent hover:underline"
                  onClick={() => retry(n => n + 1)}>Reintentar</button>
              </> : <p role="status">Activando extensión…</p>}
            </div>}
        </div>
      )}
    </section>
  );
}
