import type { IDisposable, editor } from 'monaco-editor';
import { safeWebLink, type Link } from '../../../electron/extensions/domain/document-features';
import { rangeOf, type ProviderBinding } from './binding';
import { revealPosition, type OpenTarget } from './navigation';

async function follow(binding: ProviderBinding, model: editor.ITextModel, item: Link,
  listedAt: number, originalText: string | undefined, open?: OpenTarget) {
  if (model.isDisposed()) return;
  const { monaco } = binding;
  const version = model.getVersionId();
  const source = new monaco.CancellationTokenSource();
  const cancel = () => source.cancel();
  const changes = [model.onDidChangeContent(cancel), model.onWillDispose(cancel)];
  const current = () => !model.isDisposed() && !source.token.isCancellationRequested && model.getVersionId() === version;
  try {
    let target: Link | undefined = item;
    if (version !== listedAt) {
      // Monaco keeps the old decorations during its link refresh debounce.
      // Only follow a fresh answer at the same unchanged text and range.
      const range = rangeOf(item.range);
      if (!originalText || originalText !== model.getValueInRange(range)) return;
      const updated = await binding.request('links', model, source.token, {});
      target = updated?.find(hit => monaco.Range.equalsRange(range, rangeOf(hit.range)) &&
        (!item.uri || hit.uri === item.uri));
    }
    if (target?.handle && current()) {
      target = (await binding.request('links', model, source.token, { resolve: target.handle }))?.[0];
    }
    if (!target?.uri || !current()) return;
    const file = await binding.resolve(model.uri, binding.resource(target.uri));
    if (!file || !current()) return;
    if (safeWebLink(file.path) && file.path === target.uri) {
      await window.electronAPI.openExternal(file.path);
    } else if (!safeWebLink(target.uri)) {
      await open?.(file.path, target.selection ? revealPosition(rangeOf(target.selection)) : undefined);
    }
  } finally {
    changes.forEach(change => change.dispose());
    source.dispose();
  }
}

/** Give Monaco a private click target. A stale or rejected link cannot
 * fall through to the browser or to Monaco's command URI handler. */
export function documentLinks(binding: ProviderBinding, open?: OpenTarget): IDisposable {
  const { monaco, selector, entry } = binding;
  const authority = 'provider-' + entry.key;
  const scheme = 'forge-document-link';
  const clicks = new Map<string, () => Promise<void>>();
  const registration = monaco.languages.registerLinkProvider(selector, {
    provideLinks: async (model, token) => {
      const result = await binding.request('links', model, token, {});
      if (!result) return;
      const version = model.getVersionId();
      const keys: string[] = [];
      const links = result.map(item => {
        const path = '/' + crypto.randomUUID();
        const range = rangeOf(item.range);
        const text = model.getValueLengthInRange(range) <= 4096 ? model.getValueInRange(range) : undefined;
        keys.push(path);
        clicks.set(path, () => follow(binding, model, item, version, text, open));
        const url = monaco.Uri.from({ scheme, authority, path });
        const tooltip = (item.tooltip || item.uri || 'Abrir enlace').replace(/[[\]()\\\r\n]/g, ' ');
        return { range, url, tooltip };
      });
      return { links, dispose() { keys.forEach(key => clicks.delete(key)); } };
    },
  });
  const opener = monaco.editor.registerLinkOpener({
    async open(resource) {
      if (resource.scheme !== scheme || resource.authority !== authority) return false;
      try { await clicks.get(resource.path)?.(); }
      catch { console.warn('[forge:ext] No se pudo abrir el enlace.', entry.owner); }
      return true;
    },
  });
  return { dispose() { clicks.clear(); opener.dispose(); registration.dispose(); } };
}
