import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { root, environment, markdown } from './report.mjs';
import { smoke } from './suites.mjs';

process.chdir(fileURLToPath(root));
const current = environment('all');
const reports = fs.readdirSync('reports').filter(name => name.endsWith('.json')).sort().map(name =>
  JSON.parse(fs.readFileSync('reports/' + name, 'utf8'))).filter(report =>
  report.fingerprint === current.fingerprint && report.source === current.source && report.api === current.api &&
  report.platform === current.platform && report.arch === current.arch && report.node === current.node);
const need = suite => {
  const result = reports.find(report => report.suite === suite);
  if (!result?.success) throw new Error('Falta una ejecución correcta y actual del grupo ' + suite);
  return result;
};
const contracts = need('all');
const desktop = need('desktop');
if (!desktop.observed || desktop.groups.length !== Object.keys(smoke).length) throw new Error('Faltan pruebas del ejecutable.');
const lines = [
  '# Resultados de pruebas de Forge Code', '',
  'Generado con `pnpm test:report`. Las dos ejecuciones corresponden a la misma huella de código y pruebas.',
  'Los conteos reflejan casos automatizados. Para consultar el alcance y las limitaciones de cada API,',
  'revisa la [matriz de compatibilidad](./extensions-compatibility.md).', '',
  'Los contratos SSH incluyen un transporte de prueba. La sesión con OpenSSH se documenta',
  'por separado en el [progreso del entorno remoto](./extensions-phase9-progress.md).',
  '', 'Contratos aprobados · ' + contracts.counts.passed + ' de ' + contracts.counts.tests + '.',
  'Grupos de escritorio aprobados · ' + desktop.groups.filter(row => row.passed).length + ' de ' + desktop.groups.length + '.',
  '', markdown(contracts), '', markdown(desktop),
];
fs.writeFileSync('docs/extensions-test-results.md', lines.join('\n'));
console.log('Matriz actualizada en docs/extensions-test-results.md');
