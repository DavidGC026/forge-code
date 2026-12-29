import { promises as fs } from 'node:fs';
import path from 'node:path';
import { recommend, type ProjectHint, type RecommendationSource } from '../domain/recommendations';
import { projectJson } from './project-json';

const markers = [
  {
    id: 'dbaeumer.vscode-eslint',
    files: ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts',
      '.eslintrc', '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc.yml', '.eslintrc.yaml'],
  },
  {
    id: 'esbenp.prettier-vscode',
    files: ['.prettierrc', '.prettierrc.json', '.prettierrc.yml', '.prettierrc.yaml',
      '.prettierrc.js', '.prettierrc.mjs', '.prettierrc.cjs', '.prettierrc.toml',
      'prettier.config.js', 'prettier.config.cjs', 'prettier.config.mjs', 'prettier.config.ts'],
  },
];

/** Probe only known names, without listing the project or loading executable
 * configuration. No registry client is used at this stage. */
export async function projectRecommendations(root: string) {
  const sources: RecommendationSource[] = [];
  const hints: ProjectHint[] = [];
  const warnings: string[] = [];
  for (const folder of ['.forge', '.vscode'] as const) {
    const source = folder + '/extensions.json';
    try {
      const data = await projectJson(root, folder, 'extensions.json', 64 * 1024);
      if (data) sources.push({ source, data });
    } catch { warnings.push('No se pudo leer ' + source + '. Revisa el formato y el límite de 64 KiB.'); }
  }
  for (const { id, files } of markers) {
    for (const file of files) {
      const stat = await fs.lstat(path.join(root, file)).catch(() => undefined);
      if (stat?.isFile()) { hints.push({ file, id }); break; }
    }
  }
  const result = recommend(sources, hints);
  return { items: result.items, warnings: [...warnings, ...result.warnings] };
}
