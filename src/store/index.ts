import { create } from 'zustand';
import type { EditorState } from './contract';
import { createLayoutSlice } from './slices/layoutSlice';
import { createTerminalSlice } from './slices/terminalSlice';
import { createGitSlice } from './slices/gitSlice';
import { createRemoteSlice } from './slices/remoteSlice';
import { createUpdateSlice } from './slices/updateSlice';
import { createMarketplaceSlice } from './slices/marketplaceSlice';
import { createExtensionSlice } from './slices/extensionSlice';
import { createEditorSlice } from './slices/editorSlice';
import { createGroupsSlice } from './slices/groupsSlice';
import { withGroups } from './withGroups';
import { createEditorSettingsSlice } from './slices/editorSettingsSlice';
import { createSaveSlice } from './slices/saveSlice';
import { createAiSlice } from './slices/aiSlice';
import { createWorkspaceSlice } from './slices/workspaceSlice';
import { createFilesSlice } from './slices/filesSlice';
import { createLiveServerSlice } from './slices/liveServerSlice';

export type { SelectedNode, SelectedNodeKind, EditorRevealRequest, OpenFilePathOptions, EditorState } from './contract';

export const useStore = create<EditorState>(withGroups((...args) => ({
  ...createLayoutSlice(...args),
  ...createTerminalSlice(...args),
  ...createGitSlice(...args),
  ...createRemoteSlice(...args),
  ...createUpdateSlice(...args),
  ...createMarketplaceSlice(...args),
  ...createExtensionSlice(...args),
  ...createEditorSlice(...args),
  ...createGroupsSlice(...args),
  ...createEditorSettingsSlice(...args),
  ...createSaveSlice(...args),
  ...createAiSlice(...args),
  ...createWorkspaceSlice(...args),
  ...createFilesSlice(...args),
  ...createLiveServerSlice(...args),
})));
