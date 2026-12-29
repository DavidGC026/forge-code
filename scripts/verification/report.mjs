import fs from 'node:fs';
import { fingerprint } from './fingerprint.mjs';
import { createRequire } from 'node:module';
import { group } from './suites.mjs';

export const root = new URL('../../', import.meta.url);
const require = createRequire(import.meta.url);

export function environment(suite) {
  const source = fingerprint(false);
  if (!fs.existsSync('dist-electron/forge-build.json') || require('../../dist-electron/forge-build.json').source !== source)
    throw new Error('La compilación no corresponde al código actual. Ejecuta pnpm build:electron.');
  const { FORGE_VSCODE_API_VERSION } = require('../../dist-electron/extensions/domain/vscode-engine.js');
  const expected = process.env.FORGE_TARGET_API;
  if (expected && FORGE_VSCODE_API_VERSION !== expected) throw new Error('La API objetivo no coincide con la matriz.');
  return {
    schema: 1, suite, source, date: new Date().toISOString().slice(0, 10), node: process.versions.node,
    platform: process.platform, arch: process.arch, api: FORGE_VSCODE_API_VERSION,
    version: require('../../package.json').version, fingerprint: fingerprint(),
  };
}

export function grouped(files) {
  const areas = new Map();
  for (const entry of files) {
    const label = group(entry.file);
    const totals = areas.get(label) ?? { label, passed: 0, failed: 0, skipped: 0 };
    totals.passed += entry.passed;
    totals.failed += entry.failed + entry.cancelled;
    totals.skipped += entry.skipped + entry.todo;
    areas.set(label, totals);
  }
  return [...areas.values()].sort((a, b) => a.label.localeCompare(b.label, 'es'));
}

export function markdown(report) {
  const lines = [
    '## ' + report.suite + ' · ' + report.platform + ' ' + report.arch + ' · Node ' + report.node,
    '', '**' + (report.success ? 'Ejecución correcta' : 'Ejecución fallida o incompleta') + '**',
    '', 'Forge Code ' + report.version + ' · API objetivo ' + report.api + ' · ' + report.date,
    '', '| Área | Aprobadas | Fallidas o canceladas | Omitidas o pendientes |', '| --- | ---: | ---: | ---: |',
  ];
  for (const row of report.groups) lines.push('| ' + [row.label, row.passed, row.failed, row.skipped].join(' | ') + ' |');
  if (report.observed) {
    const { duration, count, incidents } = report.observed;
    lines.push('', '### Observaciones del proceso real', '',
      '- Incidentes del proceso compartido durante la prueba de recuperación · ' + incidents,
      '- Tiempo de activación de `forge-tests.status` después de la recuperación · ' + duration + ' ms',
      '- Llamadas de `forge-tests.unsupported` detectadas a `vscode.window.registerTerminalLinkProvider` · ' + count);
  }
  lines.push('', 'Huella del código y las pruebas · `' + report.fingerprint + '`', '');
  return lines.join('\n');
}

export function record(report) {
  if (fingerprint() !== report.fingerprint) throw new Error('El código cambió mientras se ejecutaban las pruebas.');
  fs.mkdirSync('reports', { recursive: true });
  const name = 'reports/' + report.suite + '-' + report.platform + '-' + report.arch + '-node' + report.node.split('.')[0];
  fs.writeFileSync(name + '.json', JSON.stringify(report, null, 2) + '\n');
  const body = markdown(report);
  fs.writeFileSync(name + '.md', body);
  if (process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_STEP_SUMMARY)
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, body);
  console.log('Informe de pruebas · ' + name + '.md');
  if (!report.success) process.exitCode = 1;
}
