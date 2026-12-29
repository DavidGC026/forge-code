export const ColorThemeKind = Object.freeze({ Light: 1, Dark: 2, HighContrast: 3, HighContrastLight: 4 } as const);
export type ThemeKind = typeof ColorThemeKind[keyof typeof ColorThemeKind];
export type ThemeState = { id: string; kind: ThemeKind };
export const defaultTheme: ThemeState = { id: 'forge-dark', kind: ColorThemeKind.Dark };

export function kindForTheme(theme: { uiTheme?: string; data?: { type?: unknown } }): ThemeKind {
  const hint = ((theme.uiTheme ?? '') + ' ' + (theme.data?.type ?? '')).toLowerCase();
  if (hint.includes('hc-light') || hint.includes('highcontrastlight')) return ColorThemeKind.HighContrastLight;
  if (hint.includes('hc') || hint.includes('highcontrast')) return ColorThemeKind.HighContrast;
  if (hint.includes('light') || theme.uiTheme === 'vs') return ColorThemeKind.Light;
  return ColorThemeKind.Dark;
}
export function themeState(value: unknown): ThemeState {
  const raw = value as Partial<ThemeState> | undefined;
  return raw && raw.kind && Object.values(ColorThemeKind).includes(raw.kind) &&
    typeof raw.id === 'string' && raw.id.length <= 512 ? { id: raw.id, kind: raw.kind } : { ...defaultTheme };
}
