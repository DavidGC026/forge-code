import type * as Monaco from 'monaco-editor';
import type { Attachment, Mark, MarkColor, MarkGroup, MarkStyle } from '../../electron/extensions/domain/decorations';

export type MarkPalette = { light: boolean; colors: Record<string, string> };
const standard: Record<string, string> = {
  'editorError.foreground': '#f1848b', 'editorWarning.foreground': '#efc77e',
  'editorInfo.foreground': '#65b9ee', 'editorHint.foreground': '#95a6bc',
  'editorCodeLens.foreground': '#9299a6', 'descriptionForeground': '#a2a7b3',
  'editor.findMatchHighlightBackground': '#c5a57247', 'editor.wordHighlightBackground': '#80899c40',
  'editor.selectionBackground': '#42628e80', 'editor.lineHighlightBackground': '#8b96ae16',
  'editorInlayHint.foreground': '#bbc0cd', 'editorInlayHint.background': '#343740',
  'gitDecoration.addedResourceForeground': '#7ec699', 'gitDecoration.deletedResourceForeground': '#e05a68',
  'gitDecoration.modifiedResourceForeground': '#c5a572', 'focusBorder': '#e05a68',
};
function color(value: MarkColor | undefined, palette: MarkPalette): string | undefined {
  if (!value || typeof value === 'string') return value;
  const id = value.id;
  const candidate = palette.colors[id];
  if (typeof candidate === 'string' && /^#[a-f\d]{3,8}$/i.test(candidate)) return candidate;
  if (id === 'foreground' || id === 'editor.foreground') return palette.light ? '#222222' : '#d9dce3';
  return Object.prototype.hasOwnProperty.call(standard, id) ? standard[id] : undefined;
}

const properties = [
  'border', 'borderWidth', 'borderStyle', 'borderRadius', 'outline', 'outlineWidth', 'outlineStyle',
  'fontWeight', 'fontStyle', 'textDecoration', 'opacity', 'margin', 'color', 'backgroundColor', 'borderColor', 'outlineColor',
] as const;

/** Generate selectors from integers only. Text attachments go into the
 * editor model's virtual text API, never into CSS strings or HTML. */
export function markStyles(group: MarkGroup, palette: MarkPalette) {
  const theme = palette.light ? 'light' : 'dark';
  const classes = new Map<string, string>();
  function register(style: MarkStyle & { margin?: string }) {
    const declarations: string[] = [];
    for (const property of properties) {
      const value = color(style[property], palette);
      if (typeof value !== 'string' || !/^[a-zA-Z0-9 .,()%#+/-]{1,96}$/.test(value) || /url\s*\(/i.test(value)) continue;
      const name = property.replace(/[A-Z]/g, ch => '-' + ch.toLowerCase());
      declarations.push(name + ':' + value + ' !important');
    }
    if (!declarations.length) return;
    const body = declarations.join(';');
    const known = classes.get(body);
    if (known) return known;
    if (classes.size >= 128) return;
    const className = 'forge-mark-' + group.stamp + '-' + classes.size;
    classes.set(body, className);
    return className;
  }

  const options = group.options;
  const variant = options[theme];
  const style = { ...options, ...variant };
  const styleName = register(style);
  const ruler = color(style.overviewRulerColor, palette);
  function attachment(key: 'before' | 'after', mark: Mark): Monaco.editor.InjectedTextOptions | undefined {
    const base = options[key];
    const themeStyle = variant?.[key];
    const local = mark.render?.[key];
    const localTheme = mark.render?.[theme]?.[key];
    if (!base && !themeStyle && !local && !localTheme) return;
    const applied: Attachment = { ...base, ...themeStyle, ...local, ...localTheme };
    if (!applied.contentText) return;
    return { content: applied.contentText, inlineClassName: register(applied), inlineClassNameAffectsLetterSpacing: true,
      cursorStops: 3 };
  }

  function render(mark: Mark): Monaco.editor.IModelDecorationOptions {
    return {
      inlineClassName: !style.isWholeLine ? styleName : undefined, className: style.isWholeLine ? styleName : undefined,
      isWholeLine: style.isWholeLine, stickiness: style.rangeBehavior, showIfCollapsed: true,
      hoverMessage: mark.hover?.map(value => ({ value, isTrusted: false, supportHtml: false })),
      before: attachment('before', mark), after: attachment('after', mark),
      overviewRuler: ruler ? { color: ruler, position: options.overviewRulerLane ?? 7 } : undefined,
    };
  }

  return { render, css: () => [...classes].map(([body, name]) => '.monaco-editor .' + name + '{' + body + '}').join('\n') };
}
