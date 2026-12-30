import { Blocks, Check, Palette, Shapes, type LucideIcon } from 'lucide-react';
import { useStore } from '../../store';

type Option = { id: string | null; label: string; source: string };
type GroupProps = {
  label: string; icon: LucideIcon; value: string | null;
  options: Option[]; select(id: string | null): void;
};

function Group({ label, icon: Icon, value, options, select }: GroupProps) {
  return <section aria-label={label} className="px-3 py-2.5 border-t border-forge-border/60">
    <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.13em] text-forge-gold mb-1.5">
      <Icon size={12} aria-hidden />{label}
    </h3>
    {options.map((option, i) => {
      const selected = value === option.id;
      return (
        <button key={i} aria-pressed={selected} title={option.label + ' · ' + option.source}
          onClick={() => select(option.id)}
          className={'w-full flex items-center justify-between gap-2 px-2 py-1 rounded text-[12px] transition-colors ' +
            (selected ? 'forge-option-active' : 'text-forge-text hover:bg-forge-wash/5')}>
          <span className="truncate">{option.label}</span>
          <span className="flex items-center gap-1.5 shrink-0 max-w-[45%]">
            <span className="text-[10px] truncate text-forge-text-dim">{option.source}</span>
            {selected && <Check size={12} aria-hidden className="shrink-0" />}
          </span>
        </button>
      );
    })}
  </section>;
}

export default function ThemePicker() {
  const installed = useStore(s => s.installedExtensions);
  const active = useStore(s => s.activeTheme);
  const files = useStore(s => s.activeIconTheme);
  const product = useStore(s => s.activeProductIconTheme);
  const setColor = useStore(s => s.setColorTheme);
  const setFiles = useStore(s => s.setIconTheme);
  const setProduct = useStore(s => s.setProductIconTheme);

  const enabled = installed.filter(ext => ext.enabled !== false);
  const colors = enabled.flatMap(ext => ext.themes.map(t => ({ id: t.id, label: t.label, source: ext.displayName })));
  const fileIcons = enabled.flatMap(ext => (ext.iconThemes ?? []).map(t => ({ id: t.id, label: t.label, source: ext.displayName })));
  const actionIcons = enabled.flatMap(ext => (ext.productIcons?.themes ?? [])
    .map(t => ({ id: t.id, label: t.label, source: ext.displayName })));
  const defaults = { id: null, label: 'Predeterminados', source: 'Forge' };

  return <>
    <Group label="Tema de color" icon={Palette} value={active} select={id => void setColor(id ?? 'forge-dark')}
      options={[{ id: 'forge-dark', label: 'Forge Dark', source: 'Forge' }, ...colors]} />
    {fileIcons.length > 0 && <Group label="Iconos de archivos" icon={Blocks} value={files}
      select={setFiles} options={[defaults, ...fileIcons]} />}
    {actionIcons.length > 0 && <Group label="Iconos de acciones" icon={Shapes} value={product}
      select={setProduct} options={[defaults, ...actionIcons]} />}
  </>;
}
