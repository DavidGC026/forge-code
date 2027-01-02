import { Fragment, useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import type { EditorGroup } from '../store/utils/editorGroups';
import { EditorToolbar } from './Editor/EditorChrome';
import { TabBar } from './Editor/TabBar';
import MonacoWrapper from './Editor/MonacoWrapper';
import { EditorViews } from './Editor/editorViews';
import { useEditorCommands } from './Editor/useEditorCommands';
import { useEditorSync, type EditorSync } from './Editor/useEditorSync';
import ResizeDivider from './ResizeDivider';

type GroupProps = { group: EditorGroup; index: number; split: boolean; share: number; views: EditorViews; sync: EditorSync };

function GroupView({ group, index, split, share, views, sync }: GroupProps) {
  const focused = useStore((s) => s.focusedGroup === index);
  const element = useRef<HTMLElement>(null);
  // A second group is created to be used, so it starts without the focus.
  const before = useRef({ focused: focused && !split, split });
  const take = ({ target }: React.SyntheticEvent) => {
    if (!(target as Element).closest('[data-area-actions]')) useStore.getState().focusGroup(index);
  };

  // When the focus moves here through a command or a closed tab, the
  // keyboard follows. A click or Tab already left it in the right place.
  useEffect(() => {
    const gained = focused && !before.current.focused;
    // Joining the groups with the mouse removes the button which had it.
    const orphan = focused && before.current.split && !split && document.activeElement === document.body;
    before.current = { focused, split };
    const target = element.current;
    if ((!gained && !orphan) || !target || target.contains(document.activeElement)) return;
    if (useStore.getState().pendingEditorReveal?.preserveFocus) return;
    const editor = views.get(group.id);
    if (editor) editor.focus();
    else target.focus({ preventScroll: true });
  }, [focused, split, group.id, views]);

  return (
    <section ref={element} tabIndex={-1} data-editor-group={index + 1} style={{ flexGrow: share }}
      aria-label={split ? `Editor ${index + 1} de 2` : 'Editor'} onFocusCapture={take} onPointerDownCapture={take}
      className="min-w-0 min-h-0 basis-0 flex flex-col outline-none">
      <TabBar group={group} index={index} focused={focused} />
      <EditorToolbar tabId={group.active} />
      <div className="flex-1 min-h-0 overflow-hidden">
        <MonacoWrapper group={group} focused={focused} views={views} sync={sync} />
      </div>
    </section>
  );
}

/** One or two groups of tabs over the same set of open documents. */
export default function EditorArea() {
  const groups = useStore((s) => s.editorGroups);
  const direction = useStore((s) => s.splitDirection);
  const ratio = useStore((s) => s.splitRatio);
  const setSplitRatio = useStore((s) => s.setSplitRatio);
  const area = useRef<HTMLDivElement>(null);
  const [views] = useState(() => new EditorViews());
  useEditorCommands(views);
  const sync = useEditorSync(views);
  const split = groups.length > 1;
  const row = direction === 'row';

  const resize = (position: number) => {
    const rect = area.current?.getBoundingClientRect();
    if (rect) setSplitRatio(row ? (position - rect.left) / rect.width : (position - rect.top) / rect.height);
  };

  return (
    <div ref={area} className={`w-full h-full min-w-0 flex bg-forge-editor ${row ? 'flex-row' : 'flex-col'}`}>
      {groups.map((group, index) => (
        <Fragment key={group.id}>
          {index > 0 && (
            <div className={`shrink-0 bg-forge-border/70 ${row ? 'h-full w-[6px]' : 'h-[6px] w-full'}`}>
              <ResizeDivider orientation={row ? 'vertical' : 'horizontal'} label="Tamaño de los editores"
                value={ratio * 100} onDrag={resize} />
            </div>
          )}
          <GroupView group={group} index={index} split={split} views={views} sync={sync}
            share={split ? (index ? 1 - ratio : ratio) : 1} />
        </Fragment>
      ))}
    </div>
  );
}
