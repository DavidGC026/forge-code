import { useEffect, useState } from 'react';

type Feed<T> = {
  snapshot(): Promise<T>;
  onChange(accept: (state: T) => void): { dispose(): void };
};

export function useSnapshot<T extends { revision: number }>(feed: Feed<T> | undefined) {
  const [snapshot, set] = useState<T>();
  useEffect(() => {
    if (!feed) return;
    let active = true;
    let revision = -1;
    const accept = (next: T) => {
      if (!active || next.revision <= revision) return;
      revision = next.revision;
      set(next);
    };
    const watch = feed.onChange(accept);
    void feed.snapshot().then(accept).catch(() => undefined);
    return () => { active = false; watch.dispose(); };
  }, [feed]);
  return snapshot;
}
