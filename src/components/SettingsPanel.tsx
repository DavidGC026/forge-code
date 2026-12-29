import { useSyncExternalStore } from 'react';
import { monacoProviders } from '../extensions/language';
import { useStore } from '../store';
import { isThemeAvailable } from '../extensions/registry';
import {
  Bot,
  Columns2,
  KeyRound,
  Minus,
  Monitor,
  Palette,
  Plus,
  Rows2,
  Settings,
  Terminal,
  Type,
  WrapText,
} from 'lucide-react';

function SettingRow({
  label,
  description,
  children,
}: {
  label: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 py-3 border-b border-forge-border/30 last:border-b-0">
      <div className="min-w-[120px] flex-1 break-words">
        <div className="text-[13px] text-forge-text-strong">{label}</div>
        {description && (
          <div className="mt-0.5 text-[11px] leading-snug text-forge-text-dim">{description}</div>
        )}
      </div>
      <div className="max-w-full">{children}</div>
    </div>
  );
}

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative w-10 h-5 rounded-full transition-colors ${
        checked ? 'bg-forge-accent' : 'bg-forge-input border border-forge-border/60'
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

function Section({
  title,
  icon,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-5">
      <div className="flex items-center gap-2 mb-2 px-1">
        <span className="text-forge-accent">{icon}</span>
        <h3 className="text-[11px] uppercase tracking-wider text-forge-text/60 font-semibold">
          {title}
        </h3>
      </div>
      <div className="rounded-md border border-forge-border/40 bg-forge-input/20 px-3">
        {children}
      </div>
    </section>
  );
}

export default function SettingsPanel() {
  const activeTheme = useStore((s) => s.activeTheme);
  const installedExtensions = useStore((s) => s.installedExtensions);
  const setColorTheme = useStore((s) => s.setColorTheme);
  const editorFontSize = useStore((s) => s.editorFontSize);
  const setEditorFontSize = useStore((s) => s.setEditorFontSize);
  const zoomIn = useStore((s) => s.zoomIn);
  const zoomOut = useStore((s) => s.zoomOut);
  const resetZoom = useStore((s) => s.resetZoom);
  const autoSave = useStore((s) => s.autoSave);
  const formatOnSave = useStore((s) => s.formatOnSave);
  const inlayHints = useStore(s => s.inlayHints);
  const linkedEditing = useStore(s => s.linkedEditing);
  const setLanguageOption = useStore(s => s.setLanguageOption);
  const formatOnType = useStore((s) => s.formatOnType);
  const defaultFormatter = useStore(s => s.defaultFormatter);
  const setDefaultFormatter = useStore(s => s.setDefaultFormatter);
  const formatters = useSyncExternalStore(monacoProviders.subscribeFormatters, monacoProviders.getFormatters);
  const unavailable = !['auto', 'builtin', ...formatters].includes(defaultFormatter);
  const wordWrap = useStore((s) => s.wordWrap);
  const minimapEnabled = useStore((s) => s.minimapEnabled);
  const tabSize = useStore((s) => s.tabSize);
  const gitDiffMode = useStore((s) => s.gitDiffMode);
  const setAutoSave = useStore((s) => s.setAutoSave);
  const setFormatOnSave = useStore((s) => s.setFormatOnSave);
  const setFormatOnType = useStore((s) => s.setFormatOnType);
  const setWordWrap = useStore((s) => s.setWordWrap);
  const setMinimapEnabled = useStore((s) => s.setMinimapEnabled);
  const setTabSize = useStore((s) => s.setTabSize);
  const setGitDiffMode = useStore((s) => s.setGitDiffMode);
  const setAIApiKeyModalOpen = useStore((s) => s.setAIApiKeyModalOpen);
  const aiActiveProvider = useStore((s) => s.aiActiveProvider);
  const aiActiveModel = useStore((s) => s.aiActiveModel);
  const aiConfiguredProviders = useStore((s) => s.aiConfiguredProviders);
  const setBottomTab = useStore((s) => s.setBottomTab);
  const aiPanelWidth = useStore((s) => s.aiPanelWidth);
  const setAIPanelWidth = useStore((s) => s.setAIPanelWidth);
  const agentTerminalDock = useStore((s) => s.agentTerminalDock);
  const setAgentTerminalDock = useStore((s) => s.setAgentTerminalDock);
  const rightPanelMaximized = useStore((s) => s.rightPanelMaximized);
  const setRightPanelMaximized = useStore((s) => s.setRightPanelMaximized);

  const themeOptions = [
    { id: 'forge-dark', label: 'Forge Dark' },
    ...installedExtensions.flatMap((ext) =>
      ext.themes.map((t) => ({ id: t.id, label: t.label })),
    ),
  ].filter((t, i, arr) => arr.findIndex((x) => x.id === t.id) === i);

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="h-[35px] flex items-center px-4 text-[11px] uppercase tracking-wide text-forge-text/70 flex-shrink-0">
        <Settings size={13} className="mr-2 text-forge-accent" />
        Preferencias
      </div>

      <div className="flex-1 overflow-y-auto sidebar-scroll px-3 pb-6">
        <Section title="Apariencia" icon={<Palette size={14} />}>
          <SettingRow label="Tema de color" description="Colores del código y de la interfaz.">
            <select
              value={isThemeAvailable(activeTheme) ? activeTheme : 'forge-dark'}
              onChange={(e) => void setColorTheme(e.target.value)}
              className="bg-forge-input text-forge-text text-[12px] px-2 py-1 rounded border border-forge-border/60 outline-none focus:border-forge-accent/60 max-w-[180px]"
            >
              {themeOptions.map((theme) => (
                <option key={theme.id} value={theme.id}>
                  {theme.label}
                </option>
              ))}
            </select>
          </SettingRow>
          <SettingRow label="Tamaño de letra" description={`${editorFontSize} px`}>
            <div className="flex items-center gap-1">
              <button
                onClick={zoomOut}
                className="w-7 h-7 flex items-center justify-center rounded hover:bg-white/5 text-forge-text"
                title="Reducir"
              >
                <Minus size={14} />
              </button>
              <input
                type="number"
                min={8}
                max={32}
                value={editorFontSize}
                onChange={(e) => setEditorFontSize(Number(e.target.value))}
                className="w-12 bg-forge-input text-forge-text text-[12px] text-center px-1 py-1 rounded border border-forge-border/60 outline-none"
              />
              <button
                onClick={zoomIn}
                className="w-7 h-7 flex items-center justify-center rounded hover:bg-white/5 text-forge-text"
                title="Aumentar"
              >
                <Plus size={14} />
              </button>
              <button
                onClick={resetZoom}
                className="ml-1 px-2 py-1 text-[11px] rounded hover:bg-white/5 text-forge-text/60"
              >
                Restaurar
              </button>
            </div>
          </SettingRow>
          <SettingRow label="Minimapa" description="Muestra un resumen del archivo a la derecha.">
            <Toggle checked={minimapEnabled} onChange={setMinimapEnabled} label="Minimapa" />
          </SettingRow>
          <SettingRow label="Ajuste de línea" description="Adapta las líneas largas al ancho disponible.">
            <Toggle checked={wordWrap} onChange={setWordWrap} label="Ajuste de línea" />
          </SettingRow>
        </Section>

        <Section title="Editor" icon={<Type size={14} />}>
          <SettingRow label="Tabulación" description="Espacios al pulsar Tab.">
            <select
              value={tabSize}
              onChange={(e) => setTabSize(Number(e.target.value))}
              className="bg-forge-input text-forge-text text-[12px] px-2 py-1 rounded border border-forge-border/60 outline-none focus:border-forge-accent/60"
            >
              {[2, 4, 8].map((n) => (
                <option key={n} value={n}>
                  {n} {n === 1 ? 'espacio' : 'espacios'}
                </option>
              ))}
            </select>
          </SettingRow>
          <SettingRow
            label="Guardado automático"
            description="Guarda tras un segundo de inactividad."
          >
            <Toggle checked={autoSave} onChange={setAutoSave} label="Guardado automático" />
          </SettingRow>
          <SettingRow
            label="Formateador"
            description={unavailable ? 'La extensión está inactiva. Se usará el integrado cuando esté disponible.'
              : 'El modo automático da prioridad a las extensiones que admiten el archivo.'}
          >
            <select
              aria-label="Formateador"
              value={defaultFormatter}
              onChange={e => setDefaultFormatter(e.target.value)}
              title={defaultFormatter === 'auto' ? 'Automático' : defaultFormatter === 'builtin' ? 'Integrado' : defaultFormatter}
              className="max-w-full w-[192px] bg-forge-input text-forge-text text-[12px] px-2 py-1 rounded border border-forge-border/60 outline-none focus:border-forge-accent/60"
            >
              <option value="auto">Automático</option>
              <option value="builtin">Integrado</option>
              {unavailable && <option value={defaultFormatter} disabled>{defaultFormatter} (inactivo)</option>}
              {formatters.map(id => <option key={id} value={id}>
                {installedExtensions.find(ext => ext.id === id)?.displayName || id}
              </option>)}
            </select>
          </SettingRow>
          <SettingRow
            label="Formato al guardar"
            description="Formatea el documento activo antes de guardarlo."
          >
            <Toggle checked={formatOnSave} onChange={setFormatOnSave} label="Formato al guardar" />
          </SettingRow>
          <SettingRow
            label="Formato al escribir"
            description="El lenguaje decide qué teclas aplican formato, como el punto y coma."
          >
            <Toggle checked={formatOnType} onChange={setFormatOnType} label="Formato al escribir" />
          </SettingRow>
          <SettingRow label="Pistas en el código" description="Muestra nombres de parámetros y tipos junto al texto.">
            <Toggle checked={inlayHints} onChange={v => setLanguageOption('inlayHints', v)} label="Pistas en el código" />
          </SettingRow>
          <SettingRow label="Edición vinculada" description="Al editar una etiqueta, actualiza su pareja cuando el lenguaje lo permite.">
            <Toggle checked={linkedEditing} onChange={v => setLanguageOption('linkedEditing', v)} label="Edición vinculada" />
          </SettingRow>
        </Section>

        <Section title="Git" icon={<Monitor size={14} />}>
          <SettingRow
            label="Vista de cambios"
            description="Cómo se comparan las versiones en Git."
          >
            <div className="flex items-center gap-1">
              <button
                onClick={() => setGitDiffMode('inline')}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] border transition-colors ${
                  gitDiffMode === 'inline'
                    ? 'border-forge-accent text-forge-accent bg-forge-accent/10'
                    : 'border-forge-border/60 text-forge-text/60 hover:text-forge-text'
                }`}
              >
                <Rows2 size={12} />
                En línea
              </button>
              <button
                onClick={() => setGitDiffMode('side-by-side')}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] border transition-colors ${
                  gitDiffMode === 'side-by-side'
                    ? 'border-forge-accent text-forge-accent bg-forge-accent/10'
                    : 'border-forge-border/60 text-forge-text/60 hover:text-forge-text'
                }`}
              >
                <Columns2 size={12} />
                En paralelo
              </button>
            </div>
          </SettingRow>
        </Section>

        <Section title="IA" icon={<Bot size={14} />}>
          <SettingRow
            label="Proveedor activo"
            description={
              aiActiveProvider && aiActiveModel
                ? `${aiActiveProvider} · ${aiActiveModel}`
                : 'Sin proveedor'
            }
          >
            <button
              onClick={() => setAIApiKeyModalOpen(true)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded text-[12px] bg-forge-accent/15 text-forge-accent hover:bg-forge-accent/25"
            >
              <KeyRound size={13} />
              Configurar
            </button>
          </SettingRow>
          <SettingRow
            label="Proveedores configurados"
            description={`${aiConfiguredProviders.length} ${aiConfiguredProviders.length === 1 ? 'clave guardada' : 'claves guardadas'}.`}
          >
            <span className="text-[12px] text-forge-text-dim">
              {aiConfiguredProviders.length > 0
                ? aiConfiguredProviders.join(', ')
                : 'Ninguno'}
            </span>
          </SettingRow>
        </Section>

        <Section title="Terminal" icon={<Terminal size={14} />}>
          <SettingRow
            label="Terminales de agentes"
            description="Ubicación de las terminales de los agentes."
          >
            <select
              value={agentTerminalDock}
              onChange={(e) => setAgentTerminalDock(e.target.value as 'right' | 'sidebar' | 'bottom')}
              className="bg-forge-input text-forge-text text-[12px] px-2 py-1 rounded border border-forge-border/60 outline-none focus:border-forge-accent/60"
            >
              <option value="right">Derecha</option>
              <option value="sidebar">Izquierda</option>
              <option value="bottom">Abajo</option>
            </select>
          </SettingRow>
          <SettingRow
            label="Ancho del panel derecho"
            description={`${aiPanelWidth} px`}
          >
            <input
              type="range"
              min={280}
              max={720}
              value={aiPanelWidth}
              onChange={(e) => setAIPanelWidth(Number(e.target.value))}
              className="w-[130px]"
            />
          </SettingRow>
          <SettingRow
            label="Ampliar panel derecho"
            description="Amplía el espacio de trabajo de la IA."
          >
            <Toggle
              checked={rightPanelMaximized}
              onChange={setRightPanelMaximized}
              label="Ampliar panel derecho"
            />
          </SettingRow>
          <SettingRow
            label="Terminal integrada"
            description="Muestra la terminal inferior."
          >
            <button
              onClick={() => setBottomTab('terminal')}
              className="px-2.5 py-1 rounded text-[12px] border border-forge-border/60 text-forge-text hover:border-forge-accent/50 hover:text-forge-accent"
            >
              Abrir terminal
            </button>
          </SettingRow>
        </Section>
      </div>
    </div>
  );
}
