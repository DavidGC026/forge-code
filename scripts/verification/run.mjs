import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { root, environment, grouped, record } from './report.mjs';
import { desktopBuild } from './desktop-build.mjs';
import { smoke, suiteFiles } from './suites.mjs';

process.chdir(fileURLToPath(root));
const [suite = 'all', binary] = process.argv.slice(2);
const details = environment(suite);

function run(args, env = process.env) {
  const child = spawnSync(process.execPath, args, { stdio: 'inherit', env, shell: false });
  if (child.error) throw child.error;
  return child.status === 0;
}

function contracts(suite) {
  const files = suiteFiles(suite);
  if (!files.length) throw new Error('No se encontraron pruebas.');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-report-'));
  const temp = path.join(directory, 'result.json');
  try {
    const env = { ...process.env };
    if (suite === 'stress') env.FORGE_CHECK_ROUNDS ??= '10000';
    const passed = run([
      ...(!process.features.typescript ? ['--experimental-strip-types'] : []),
      '--test', '--test-timeout=60000', '--test-reporter=spec', '--test-reporter-destination=stdout',
      '--test-reporter=' + new URL('reporter.mjs', import.meta.url).href,
      '--test-reporter-destination=' + temp, ...files,
    ], env);
    const output = JSON.parse(fs.readFileSync(temp, 'utf8'));
    const actual = new Set(output.files.map(item => item.file));
    const total = output.files.reduce((count, item) => count + item.tests, 0);
    const complete = files.length === actual.size && files.every(file => actual.has(file)) &&
      total === output.result?.tests && output.files.every(item => item.tests > 0);
    if (!complete) console.error('El informe no incluye todos los archivos o casos elegidos.');
    const generated = files.includes('tests/extensions/generated-inputs.test.cjs') ? {
      seed: Number(env.FORGE_CHECK_SEED ?? 20261229), rounds: Number(env.FORGE_CHECK_ROUNDS ?? 128),
    } : undefined;
    return { ...details, success: !!(passed && complete && output.result?.success), generated,
      counts: output.result, groups: grouped(output.files), files: output.files };
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function desktop() {
  if (desktopBuild(binary) !== details.source)
    throw new Error('El ejecutable no coincide con el código actual. Vuelve a empaquetar Forge.');
  const groups = [];
  let observed;
  for (const [script, label] of Object.entries(smoke)) {
    const args = ['tests/smoke/' + script + '.cjs'];
    if (binary) args.push(path.resolve(binary));
    const result = spawnSync(process.execPath, args, {
      stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', shell: false,
    });
    if (result.error) throw result.error;
    process.stdout.write(result.stdout);
    const ok = result.status === 0;
    if (ok && script === 'health') {
      const line = result.stdout.split('\n').find(value => value.startsWith('FORGE_TEST_HEALTH '));
      const { duration, count, incidents } = JSON.parse(line.slice('FORGE_TEST_HEALTH '.length));
      observed = { duration, count, incidents };
    }
    groups.push({ label, passed: Number(ok), failed: Number(!ok), skipped: 0 });
  }
  return { ...details, observed, success: groups.every(group => group.passed === 1), groups };
}

record(suite === 'desktop' ? desktop() : contracts(suite));
