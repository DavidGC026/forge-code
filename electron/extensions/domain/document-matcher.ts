import type { DocumentFilter } from './providers';
import { compileWorkspaceGlob } from './glob-matcher';

type Candidate = {
  languageId: string;
  resource: string;
  uri: { scheme: string; path: string };
};

// A formatter may advertise hundreds of literal suffixes. Match this common
// shape as one set, keeping the general glob expansion bound unchanged.
function compilePattern(raw: string) {
  const suffixes = raw.length <= 1024 && /^(.*\*)\.\{([a-zA-Z0-9_+.,-]+)\}$/.exec(raw);
  if (!suffixes) return compileWorkspaceGlob(raw);
  const prefix = compileWorkspaceGlob(suffixes[1]);
  const extensions = new Set(suffixes[2].split(','));
  return {
    test(path: string) {
      const start = path.lastIndexOf('/');
      for (let i = path.lastIndexOf('.'); i > start; i = path.lastIndexOf('.', i - 1)) {
        if (extensions.has(path.slice(i + 1)) && prefix.test(path.slice(0, i))) return true;
        if (i === 0 || path.length - i > 1024) break;
      }
      return false;
    },
  };
}

export function documentMatcher(filters: DocumentFilter[]) {
  const candidates = filters.map(({ language, scheme, pattern, notebookType }) => {
    const base = pattern?.base?.replace(/\\/g, '/').replace(/\/$/, '');
    const raw = pattern?.pattern.replace(/\\/g, '/');
    const matcher = raw ? compilePattern(raw.replace(/^\//, '')) : undefined;
    return (doc: Candidate) => {
      if (notebookType) return 0;
      let score = 0;
      for (const [asked, actual] of [[language, doc.languageId], [scheme, doc.uri.scheme]]) {
        if (!asked) continue;
        if (asked === '*') score = Math.max(score, 5);
        else if (asked === actual) score = 10;
        else return 0;
      }
      if (matcher) {
        let path = (base ? doc.resource : doc.uri.path).replace(/\\/g, '/');
        if (base && !path.startsWith(base + '/')) return 0;
        path = base ? path.slice(base.length + 1) : path.replace(/^\//, '');
        if (!matcher.test(path)) return 0;
        score = 10;
      }
      return score;
    };
  });
  return (doc: Candidate) => {
    let score = 0;
    for (const match of candidates) {
      score = Math.max(score, match(doc));
      if (score === 10) break;
    }
    return score;
  };
}
