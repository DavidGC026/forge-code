import { useMemo } from 'react';
import { Keyboard } from 'lucide-react';
import { detectPlatform, summarizeCommands } from '../extensions/commands';
import { extensionCommandService } from '../extensions/registry';
import type { InstalledExtension } from '../types';

/** Surfaces where a command shows up, in the wording of the UI rather than
 *  the raw menu id (unknown ids fall back to the id itself). */
const MENU_LABELS: Record<string, string> = {
  'explorer/context': 'Menú del explorador',
  'editor/context': 'Menú del editor',
  'editor/title': 'Título del editor',
  commandPalette: 'Paleta de comandos',
};

/**
 * The commands and keybindings an installed extension declares, with the
 * shortcut that reaches each one on this platform and where it surfaces.
 *
 * A declared command is only runnable once something stands behind it: a
 * handler the Extension Host registered, or an `onCommand:` activation
 * event that will produce one. The section says which per command instead
 * of pretending they all work.
 */
export default function ExtensionContributionsSection({
  extension,
}: {
  extension: InstalledExtension;
}) {
  const platform = useMemo(() => detectPlatform(), []);
  const commands = useMemo(
    () => summarizeCommands(extension, platform),
    [extension, platform],
  );

  if (commands.length === 0) return null;

  return (
    <div className="mb-5">
      <div className="text-[11px] font-semibold uppercase tracking-[0.13em] text-forge-gold mb-1">
        Comandos ({commands.length})
      </div>
      {commands.map((summary) => {
        const surfaces = extension.menus
          .filter((item) => item.command === summary.command)
          .map((item) => MENU_LABELS[item.menu] ?? item.menu);
        const runnable = extensionCommandService.hasHandler(summary.command);

        return (
          <div
            key={summary.command}
            className="py-2 border-b border-forge-border/30 last:border-b-0"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="text-[12px] text-forge-text-strong leading-snug">
                {summary.title}
              </span>
              {summary.keybindings.length > 0 && (
                <span className="flex flex-col items-end gap-0.5 flex-shrink-0">
                  {summary.keybindings.map((binding, index) => (
                    <span
                      key={`${binding.chord}-${index}`}
                      title={binding.when ? `Condición · ${binding.when}` : undefined}
                      className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] ${
                        binding.label
                          ? 'border-forge-border/60 bg-forge-input text-forge-text/75'
                          : 'border-forge-warning/25 bg-forge-warning/10 text-forge-warning/80'
                      }`}
                    >
                      <Keyboard size={9} />
                      {binding.label ?? `${binding.chord} (no compatible)`}
                    </span>
                  ))}
                </span>
              )}
            </div>
            <code className="block mt-0.5 text-[10px] text-forge-text-dim break-all">
              {summary.command}
            </code>
            <div className="mt-0.5 text-[10px] text-forge-text-dim">
              {surfaces.length > 0 ? surfaces.join(' · ') : 'Paleta de comandos'}
              {!runnable && ' · pendiente de registro'}
            </div>
            {summary.enablement && (
              <div
                className="mt-0.5 text-[10px] text-forge-text-dim truncate"
                title={summary.enablement}
              >
                Condición · {summary.enablement}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
