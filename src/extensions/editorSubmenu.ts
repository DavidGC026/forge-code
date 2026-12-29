import { create } from 'zustand';

type Menu = { owner: string; id: string; resource: string | null };
export const useEditorSubmenu = create<{ menu?: Menu }>(() => ({}));

export function showEditorSubmenu(owner: string, id: string, resource: string | null) {
  useEditorSubmenu.setState({ menu: { owner, id, resource } });
}

export function hideEditorSubmenu() {
  useEditorSubmenu.setState({ menu: undefined });
}
