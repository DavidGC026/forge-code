import { useEffect, useMemo, type RefObject } from 'react';
import type { editor } from 'monaco-editor';
import { hideEditorSubmenu, useEditorSubmenu } from '../../extensions/editorSubmenu';
import { menuTree } from '../../extensions/menus';
import { extensionCommandService } from '../../extensions/registry';
import { ActionsMenu, matchingMenu, useMenuEntries } from '../Extensions/ActionsMenu';

type Props = { current: RefObject<editor.IStandaloneCodeEditor | null>; file: string };

export default function EditorSubmenu({ current, file }: Props) {
  const { menu } = useEditorSubmenu();
  const items = useMenuEntries('editor/context');
  const anchor = useMemo(() => {
    const focused = current.current;
    const pos = focused?.getPosition();
    const caret = pos && focused?.getScrolledVisiblePosition(pos);
    const node = focused?.getDomNode()?.getBoundingClientRect();
    return { x: (node?.x ?? 0) + (caret?.left ?? 20), y: (node?.y ?? 0) + (caret?.top ?? 20) + (caret?.height ?? 0) };
  }, [menu, current]);
  const selected = menu && menu.resource === file ? menuTree(matchingMenu(items, {
    editorTextFocus: true, editorFocus: true, textInputFocus: true, inputFocus: true,
  })).find(item => item.ownerId === menu.owner && item.branch?.id === menu.id) : undefined;
  useEffect(() => { if (menu && !selected) hideEditorSubmenu(); }, [menu, selected]);
  useEffect(() => hideEditorSubmenu, []);
  if (!menu || !selected?.branch) return null;
  return <ActionsMenu key={selected.branch.id} anchor={anchor} nested label={selected.title}
    items={selected.branch.items} close={hideEditorSubmenu} run={item => {
      current.current?.focus();
      extensionCommandService.execute(item.command, { $forgeResource: file });
    }}/>;
}
