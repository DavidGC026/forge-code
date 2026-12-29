import { useEffect } from 'react';
import TreeViews from './Extensions/TreeViews';
import { useTrees } from '../extensions/treeCatalog';
import { useStore } from '../store';
import ExtensionsPanel from './ExtensionsPanel';
import SettingsPanel from './SettingsPanel';
import ExplorerPanel, { BottomSections } from './Sidebar/ExplorerPanel';
import ExtensionScm from './Extensions/ExtensionScm';
import SourceControlPanel from './Sidebar/SourceControlPanel';
import RunDebugPanel from './Sidebar/RunDebugPanel';
import AgentsPanel from './Sidebar/AgentsPanel';
import SearchPanel from './Sidebar/SearchPanel';

const panelNames = {
  explorer: 'Explorador', search: 'Búsqueda', git: 'Control de versiones',
  debug: 'Ejecutar', agents: 'Agentes', extensions: 'Extensiones', settings: 'Preferencias',
};

export default function SideBar() {
  const activeSidebarPanel = useStore((s) => s.activeSidebarPanel);

  const group = useTrees(s => s.containers.find(g => g.id === activeSidebarPanel));
  const custom = activeSidebarPanel.startsWith('view:');
  useEffect(() => {
    if (custom && !group) useStore.setState({ activeSidebarPanel: 'explorer' });
  }, [custom, group]);

  const renderPanel = () => {
    if (custom && group) return <TreeViews title={group.title} views={group.views} />;
    switch (activeSidebarPanel) {
      case 'search': return <SearchPanel />;
      case 'git': return <><SourceControlPanel /><ExtensionScm /></>;
      case 'debug': return <RunDebugPanel />;
      case 'agents': return <AgentsPanel />;
      case 'extensions': return <ExtensionsPanel />;
      case 'settings': return <SettingsPanel />;
      default: return <ExplorerPanel />;
    }
  };

  return (
    <aside aria-label={custom ? group?.title : panelNames[activeSidebarPanel as keyof typeof panelNames]} className="w-full h-full bg-forge-sidebar flex flex-col border-r border-forge-border/70 overflow-hidden">
      <div className="flex-1 min-h-0 overflow-hidden flex flex-col">{renderPanel()}</div>
      {!custom && group && <TreeViews views={group.views} />}
      {activeSidebarPanel === 'explorer' && <BottomSections />}
    </aside>
  );
}
