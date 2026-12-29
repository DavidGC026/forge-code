import { Loader2 } from 'lucide-react';
import type { QuickButton, QuickState, QuickChange } from '../../../electron/extensions/domain/workbench-ui';
import { submit } from '../../extensions/uiStore';
import { ProductIcon } from './ProductIcon';

export function quickAction(key: number, state: QuickState, change: QuickChange) {
  if (state.enabled) void submit({ key, action: 'quick', stamp: state.stamp, change });
}

export function QuickButtons({ id, state, item, buttons = state.buttons }: {
  id: number; state: QuickState; item?: number; buttons?: QuickButton[];
}) {
  return <>
    {item === undefined && state.busy &&
      <Loader2 role="status" aria-label="Procesando" size={15} className="motion-safe:animate-spin text-forge-gold mt-1" />}
    {buttons.map((button, index) => (
      <button key={index} type="button" aria-label={button.title} disabled={!state.enabled}
        title={button.title} onMouseDown={e => e.preventDefault()}
        onClick={e => {
          e.stopPropagation();
          quickAction(id, state, { kind: 'button', button: index, item });
        }} className="forge-toolbar-button shrink-0 disabled:opacity-40">
        <ProductIcon name={button.icon} />
      </button>
    ))}
  </>;
}
