import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { fileIcons, resolveFileIcon, type IconQuery } from '../../extensions/iconTheme';

export function useFileIcons() {
  return useSyncExternalStore(fileIcons.subscribe, fileIcons.snapshot);
}

export function ResourceIcon({ fallback = null, ...query }: IconQuery & { fallback?: ReactNode }) {
  const { theme, fonts, kind } = useFileIcons();
  const [failed, fail] = useState<string>();
  const icon = theme && resolveFileIcon(theme, query, kind);
  const classes = 'w-[15px] h-[15px] shrink-0 select-none';
  if (!icon) return <>{fallback}</>;
  if (typeof icon === 'string') {
    if (icon === failed) return <>{fallback}</>;
    return <img data-file-icon={theme.id} src={icon} alt="" draggable={false} onError={() => fail(icon)}
      className={classes + ' object-contain'} />;
  }
  const family = fonts[icon.font]?.family;
  if (!family) return <>{fallback}</>;
  return <span aria-hidden data-file-icon={theme.id} className={classes + ' inline-flex justify-center items-center'}
    style={{ fontFamily: family, fontSize: 15 * (icon.size ?? 100) / 100, lineHeight: 1,
      color: icon.color, fontWeight: 400 }}>{icon.glyph}</span>;
}
