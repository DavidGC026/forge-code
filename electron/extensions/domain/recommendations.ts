import { extensionId } from './catalog';

export type Recommendation = { id: string; reasons: string[] };
export type Recommendations = { items: Recommendation[]; warnings: string[] };
export type RecommendationSource = { source: string; data: Record<string, unknown> };
export type ProjectHint = { file: string; id: string };

/** Combine explicit and inferred recommendations locally. A project's
 * exclusion always wins, even over a suggestion from a different source. */
export function recommend(sources: RecommendationSource[], hints: ProjectHint[]): Recommendations {
  const suggestions = new Map<string, Set<string>>();
  const unwanted = new Set<string>();
  const warnings: string[] = [];
  const add = (id: string, reason: string) => {
    if (!suggestions.has(id)) suggestions.set(id, new Set());
    suggestions.get(id)!.add(reason);
  };
  for (const { source, data } of sources) {
    for (const key of ['recommendations', 'unwantedRecommendations']) {
      const values = data[key];
      if (values === undefined) continue;
      if (!Array.isArray(values)) { warnings.push(source + ' · Se esperaba una lista en ' + key + '.'); continue; }
      let invalid = false;
      for (const value of values) {
        const id = extensionId(value);
        if (!id) { invalid = true; continue; }
        if (key === 'recommendations') add(id, source);
        else unwanted.add(id);
      }
      if (invalid) warnings.push(source + ' · Se omitieron identificadores inválidos.');
    }
  }
  for (const { file, id } of hints) add(id, file);
  const entries = [...suggestions].filter(([id]) => !unwanted.has(id));
  if (entries.length > 100) warnings.push('Se muestran las primeras 100 recomendaciones.');
  return { items: entries.slice(0, 100).map(([id, reasons]) => ({ id, reasons: [...reasons] })), warnings };
}
