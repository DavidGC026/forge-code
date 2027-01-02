import type { Monaco } from '@monaco-editor/react';
import type { editor, Selection } from 'monaco-editor';
import type { Tab } from '../../types';
import { useStore } from '../../store';
import { lspClient, pathToFileUri } from '../../lsp/client';
import { attachMonaco as attachExtensionMonaco } from '../../extensions/registry';
import { runEditorAIAction, type EditorAIActionKind } from '../../ai/quickActions';
import { defineForgeTheme } from './forgeTheme';

type Instance = editor.IStandaloneCodeEditor;

export function modelUri(filePath: string) {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(filePath) ? filePath : pathToFileUri(filePath);
}

/** Runs before each editor is created. Every step is idempotent. */
export function setupMonaco(monaco: Monaco) {
  defineForgeTheme(monaco);

  // Register themes/snippets contributed by installed VSIX extensions.
  // If the extension list was fetched before Monaco loaded, this replays it.
  try {
    attachExtensionMonaco(monaco);
  } catch (err) {
    console.warn('[forge] extension registry attach failed:', (err as Error)?.message);
  }

  // ── Disable Monaco's built-in TS/JS semantic diagnostics ──────────
  // Monaco ships a bundled TypeScript service that doesn't know about
  // the user's tsconfig, node_modules or types-installed packages.
  // typescript-language-server (running in the Electron main process)
  // gives us accurate, project-aware diagnostics; we plumb those in
  // via lspClient.applyDiagnostics() instead. Syntax validation is
  // kept ON because Monaco's parser also tokens cheap stuff (mismatched
  // braces, stray characters) we want to highlight regardless.
  try {
    monaco.languages.typescript.typescriptDefaults.setDiagnosticsOptions({
      noSemanticValidation: true,
      noSyntaxValidation: false,
    });
    monaco.languages.typescript.javascriptDefaults.setDiagnosticsOptions({
      noSemanticValidation: true,
      noSyntaxValidation: false,
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.debug('[forge] Monaco TS diagnostics setup skipped:', (err as Error)?.message);
  }

  // Wire the LSP client into Monaco. attachMonaco is idempotent — it
  // registers the providers and the diagnostics listener exactly once.
  try {
    lspClient.attachMonaco(monaco);
  } catch (err) {
    console.warn('[forge] LSP attach failed:', (err as Error)?.message);
  }
}

const aiActions: { id: string; label: string; kind: EditorAIActionKind; order: number }[] = [
  { id: 'forge-ai-explain', label: 'IA: Explicar selección', kind: 'explain', order: 1 },
  { id: 'forge-ai-refactor', label: 'IA: Refactorizar selección', kind: 'refactor', order: 2 },
  { id: 'forge-ai-document', label: 'IA: Documentar selección', kind: 'document', order: 3 },
  { id: 'forge-ai-fix', label: 'IA: Corregir con diagnósticos', kind: 'fix', order: 4 },
];

/** Context menu actions on the selection, or the whole file without one. */
export function addAIActions(instance: Instance, current: () => Tab | undefined) {
  const run = (kind: EditorAIActionKind) => {
    const tab = current();
    const model = instance.getModel();
    if (!tab || tab.virtual || tab.mounted || tab.imageDataUrl || !model) return;

    const selection = instance.getSelection();
    const hasSelection = Boolean(selection && !selection.isEmpty());
    const code = hasSelection && selection ? model.getValueInRange(selection) : model.getValue();

    const ws = useStore.getState().workspacePath;
    const norm = tab.path.replace(/\\/g, '/');
    const wsNorm = ws ? ws.replace(/\\/g, '/') : '';
    const relPath =
      wsNorm && norm.startsWith(wsNorm + '/') ? norm.slice(wsNorm.length + 1) : tab.name;

    void runEditorAIAction(
      kind,
      {
        relPath,
        language: tab.language || 'plaintext',
        code,
        wholeFile: !hasSelection,
        startLine: selection?.startLineNumber,
        endLine: selection?.endLineNumber,
      },
      tab.path,
    );
  };
  for (const { id, label, kind, order } of aiActions) instance.addAction({
    id, label, contextMenuGroupId: '0_forge_ai', contextMenuOrder: order, run: () => run(kind),
  });
}

/** Runs an action chosen outside the editor, such as the command palette. */
export async function runAction(instance: Instance, actionId: string) {
  instance.focus();
  const action = actionId === 'editor.action.rename'
    ? instance.getAction('forge.action.rename') ?? instance.getAction(actionId)
    : instance.getAction(actionId);
  if (action) await action.run();
  else if (['editor.action.revealDefinition', 'editor.action.goToReferences', 'editor.action.revealDeclaration',
    'editor.action.goToImplementation', 'editor.action.goToTypeDefinition'].includes(actionId)) {
    // Monaco registers these as commands instead of standalone actions.
    instance.trigger('forge.palette', actionId, null);
  }
}

/** What Claude Code reads as the current selection. */
export function shareSelection(instance: Instance, tab: Tab | undefined, selection: Selection | null) {
  const model = instance.getModel();
  if (!tab || tab.virtual || tab.mounted || tab.imageDataUrl || !model || !selection) {
    window.electronAPI?.claudeIde?.updateSelection(null);
    return;
  }
  window.electronAPI?.claudeIde?.updateSelection({
    text: model.getValueInRange(selection),
    filePath: tab.path,
    fileUrl: modelUri(tab.path),
    selection: {
      start: { line: selection.startLineNumber - 1, character: selection.startColumn - 1 },
      end: { line: selection.endLineNumber - 1, character: selection.endColumn - 1 },
      isEmpty: selection.isEmpty(),
    },
  });
}
