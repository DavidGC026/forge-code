import { LockKeyhole, ChevronRight, Command, Globe, Save, TerminalSquare } from 'lucide-react';
import { useStore } from '../../store';
import { displayPath } from '../../store/utils/editorPaths';
import MountedToolbar from './MountedToolbar';
import { EditorActions } from '../Extensions/ActionsMenu';

/** Path and actions of the document one group is showing. */
export function EditorToolbar({ tabId }: { tabId: string | null }) {
  const activeTab = useStore((s) => s.openTabs.find((t) => t.id === tabId));
  const workspacePath = useStore((s) => s.workspacePath);
  const saveFile = useStore((s) => s.saveFile);
  const setCommandPaletteOpen = useStore((s) => s.setCommandPaletteOpen);
  const setBottomTab = useStore((s) => s.setBottomTab);
  const toggleLiveServer = useStore((s) => s.toggleLiveServer);
  const problems = useStore((s) => s.problems);

  if (!activeTab || activeTab.gitDiff || activeTab.extension || activeTab.notebook || activeTab.webview || activeTab.custom) return null;

  if (activeTab.mounted) return <MountedToolbar tab={activeTab} />;
  if (activeTab.virtual) return (
    <div className="h-[30px] shrink-0 flex items-center gap-2 border-b border-forge-border/70 bg-forge-editor px-3 text-xs text-forge-text-dim">
      <LockKeyhole size={12} className="shrink-0 text-forge-gold" />
      <span className="shrink-0">Solo lectura</span>
      <span className="truncate">{activeTab.virtual.owner}</span>
      <span className="ml-auto truncate">{activeTab.name}</span>
    </div>
  );

  const rel = relativizePath(workspacePath, activeTab.path);
  const crumbs = rel.split('/').filter(Boolean);
  const fileProblems = problems.filter((p) => p.filePath === activeTab.path);
  const errorCount = fileProblems.filter((p) => p.severity === 1).length;
  const warningCount = fileProblems.filter((p) => p.severity === 2).length;

  return (
    <div className="h-[30px] shrink-0 bg-forge-editor/95 border-b border-forge-border/70 flex items-center justify-between px-3 select-none">
      <div className="min-w-0 flex items-center gap-1 text-[12px] text-forge-text-dim">
        {crumbs.map((crumb, index) => {
          const isLast = index === crumbs.length - 1;
          return (
            <span key={`${crumb}-${index}`} className="flex items-center min-w-0">
              <span className={`truncate max-w-[180px] ${isLast ? 'text-forge-text font-medium' : ''}`}>
                {crumb}
              </span>
              {!isLast && <ChevronRight size={13} className="mx-1 text-forge-text-dim/75 flex-shrink-0" />}
            </span>
          );
        })}
      </div>

      <div className="flex items-center gap-1.5 flex-shrink-0">
        <span className="hidden 2xl:flex items-center gap-1.5 text-[11px] text-forge-text-dim mr-2">
          {activeTab.isUnsaved ? 'Sin guardar' : 'Guardado'}
          <span className="w-1 h-1 rounded-full bg-forge-text/30" />
          {activeTab.language}
          {fileProblems.length > 0 && (
            <>
              <span className="w-1 h-1 rounded-full bg-forge-text/30" />
              <span className={errorCount > 0 ? 'text-forge-danger' : 'text-forge-warning'}>
                {errorCount}E {warningCount}W
              </span>
            </>
          )}
        </span>
        <EditorActions resource={activeTab.path} />
        <button className="forge-toolbar-button" title="Guardar" aria-label="Guardar" onClick={() => void saveFile(activeTab.id)}>
          <Save size={14} />
        </button>
        <button className="forge-toolbar-button" title="Live Server" aria-label="Live Server" onClick={() => void toggleLiveServer(activeTab.path)}>
          <Globe size={14} />
        </button>
        <button className="forge-toolbar-button" title="Abrir terminal" aria-label="Abrir terminal" onClick={() => setBottomTab('terminal')}>
          <TerminalSquare size={14} />
        </button>
        <button className="forge-toolbar-button" title="Paleta de comandos" aria-label="Paleta de comandos" onClick={() => setCommandPaletteOpen(true)}>
          <Command size={14} />
        </button>
      </div>
    </div>
  );
}

export function relativizePath(workspacePath: string | null, fullPath: string): string {
  if (!workspacePath) return displayPath(fullPath);
  const norm = fullPath.replace(/\\/g, '/');
  const ws = workspacePath.replace(/\\/g, '/');
  const file = displayPath(norm);
  const folder = displayPath(ws).replace(/\/$/, '');
  return file.startsWith(folder + '/') ? file.slice(folder.length + 1) : displayPath(fullPath);
}
