import { app } from 'electron';
import { parseExternalLink } from '../domain/extension-uri';

/** Only accept standalone forge:// arguments. Keep startup deliveries in
 * memory until restoration selects the workspace, trust and host generation. */
export function listenForLinks(
  open: (uri: string) => Promise<boolean>,
  anotherWindow: (focus: boolean) => void,
) {
  let ready = false;
  const queue: string[] = [];
  let draining = false;

  async function drain() {
    if (draining || !ready) return;
    draining = true;
    try {
      while (queue.length && ready) await open(queue.shift()!).catch(() => false);
    } finally { draining = false; }
  }

  const incoming = (value: string) => {
    const link = parseExternalLink(value);
    if (link?.kind !== 'extension' || queue.length >= 8) return;
    queue.push(link.value);
    void drain();
  };
  const argument = (args: string[]) => args.find(arg => /^forge:\/\//i.test(arg));

  const primary = app.requestSingleInstanceLock();
  if (primary) {
    app.on('open-url', (event, url) => {
      event.preventDefault();
      incoming(url);
    });
    app.on('second-instance', (_, args) => {
      const uri = argument(args);
      if (uri) incoming(uri);
      else if (ready) anotherWindow(args.includes('--focus-profile'));
    });
    const initial = argument(process.argv.slice(1));
    if (initial) incoming(initial);
    app.on('before-quit', () => { ready = false; queue.length = 0; });
  }
  return { primary, ready() { ready = true; void drain(); } };
}
