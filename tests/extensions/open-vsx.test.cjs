'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createStoredZip } = require('./helpers/stored-zip.cjs');
const { RegistryHttp } = require('../../dist-electron/extensions/infrastructure/open-vsx/http.js');
const { OpenVsxCatalog } = require('../../dist-electron/extensions/infrastructure/open-vsx-catalog.js');
const { catalogChoice, packageSource } = require('../../dist-electron/extensions/domain/catalog.js');
const { compareExtensionVersions } = require('../../dist-electron/extensions/domain/extension-version.js');

const origin = 'https://open-vsx.org';
const id = 'example.ink';
const bytes = createStoredZip([{ name: 'extension/package.json', data: '{"name":"ink"}' }]);
const digest = crypto.createHash('sha256').update(bytes).digest('hex');
const keyUrl = origin + '/api/-/public-key/' + crypto.randomUUID();
const keys = crypto.generateKeyPairSync('ed25519');
const pem = keys.publicKey.export({ type: 'spki', format: 'pem' });
const signature = data => createStoredZip([{ name: '.signature.sig', data: crypto.sign(null, data, keys.privateKey) }]);

function release(version = '1.0.0', targetPlatform = 'universal', extra = {}) {
  const address = origin + '/api/Example/ink/' + (targetPlatform === 'universal' ? '' : targetPlatform + '/') +
    version + '/file/Example.ink-' + version;
  return {
    namespace: 'Example', name: 'ink', version, targetPlatform, engines: { vscode: '^1.70.0' },
    files: { download: address + '.vsix', sha256: address + '.sha256', signature: address + '.sigzip', publicKey: keyUrl },
    ...extra,
  };
}
function setup(t, list, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-ovsx-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const calls = [];
  const catalog = new OpenVsxCatalog({
    tempDir: () => dir, platform: 'linux-x64',
    async fetchImpl(url, options) {
      assert.equal(options.credentials, 'omit');
      assert.equal(options.redirect, 'manual');
      const route = new URL(url);
      calls.push(route);
      if (route.pathname === '/api/v2/-/query') {
        assert.equal(route.searchParams.get('extensionId'), id);
        if (typeof list === 'function') return list(route.searchParams);
        return Response.json({ extensions: list, totalSize: list.length });
      }
      for (const [suffix, data] of Object.entries(overrides)) if (url.endsWith(suffix)) return new Response(data);
      if (url === keyUrl) return new Response(pem);
      if (url.endsWith('.vsix')) return new Response(bytes);
      if (url.endsWith('.sha256')) return new Response(digest + '  example.vsix\n');
      if (url.endsWith('.sigzip')) return new Response(signature(bytes));
      throw Error('Ruta inesperada ' + url);
    },
  });
  return { catalog, calls, dir };
}

test('Open VSX selects stable releases compatible with the host, engine and requested channel', async t => {
  const { catalog, calls } = setup(t, [
    release('5.0.0', 'win32-x64'), release('4.0.0', 'linux-x64', { engines: { vscode: '^1.95.0' } }),
    release('3.0.0', 'universal', { preRelease: true }), release('2.8.0-rc.10'), release('2.8.0-rc.2'),
    release('2.7.0', 'web'), release('2.7.0'), release('2.7.0', 'linux-x64', {
      dependencies: [{ namespace: 'Example', extension: 'core' }, 'example.core', 'bad/one'],
      bundledExtensions: [{ namespace: 'Example', extension: 'tools' }],
    }), release('8.0.0', 'web', { downloadable: false }), release('9.0.0', 'web', { name: 'other' }), null,
  ]);
  const [versions, stable, preview] = await Promise.all([
    catalog.versions('Example.ink'), catalog.latestMetadata(id), catalog.latestMetadata(id, { channel: 'preview' }),
  ]);
  assert.equal(calls.length, 1);
  assert.deepEqual(versions.map(v => v.version), ['8.0.0', '4.0.0', '3.0.0', '2.8.0-rc.10', '2.8.0-rc.2', '2.7.0']);
  assert.equal(versions.at(-1).targetPlatform, 'linux-x64');
  assert.equal(versions[1].compatible, false);
  assert.deepEqual(stable, { id, version: '2.7.0', extensionDependencies: ['example.core'], extensionPack: ['example.tools'] });
  assert.equal(preview.version, '3.0.0');
  const pinned = await catalog.latestMetadata(id, { version: '2.7.0' });
  assert.equal(calls.at(-1).searchParams.get('extensionVersion'), '2.7.0');
  assert.equal(pinned.version, '2.7.0');
  await assert.rejects(catalog.latestMetadata(id, { version: '3.0.0' }), { code: 'incompatible-engine' });
  await assert.rejects(catalog.latestMetadata(id, { version: '5.0.0' }), { code: 'not-found' });
  await assert.rejects(catalog.downloadVsix({ ...pinned }), { code: 'integrity-failed' });
  assert.equal(compareExtensionVersions('1.0.0+new', '1.0.0+old'), 0);
  assert.ok(compareExtensionVersions('1.0.0-rc.3', '1.0.0-rc.beta') < 0);
});

test('Open VSX paginates before platform filtering and retries failed queries', async t => {
  let failed = false;
  const { catalog, calls } = setup(t, params => {
    if (!failed) { failed = true; return new Response('bad JSON'); }
    return Response.json({ totalSize: 2, extensions: [params.get('offset') === '0' ?
      release('4.0.0', 'darwin-arm64') : release('3.0.0')] });
  });
  await assert.rejects(catalog.versions(id), { code: 'download-failed' });
  assert.equal((await catalog.latestMetadata(id)).version, '3.0.0');
  assert.equal(calls.length, 3);
});

test('invalid IDs, channels, version paths and stored provenance are rejected locally', async t => {
  const { catalog, calls } = setup(t, []);
  for (const value of [null, {}, 'bad', '../x.foo', 'x..y', 'example.foo?a=1']) {
    await assert.rejects(catalog.versions(value), { code: 'not-found' });
  }
  for (const choice of [null, [], { version: '1.0.0/../' }, { version: '1...' }, { channel: 'fast' }]) {
    assert.throws(() => catalogChoice(choice));
  }
  assert.equal(calls.length, 0);
  assert.equal(packageSource({ kind: 'open-vsx', verification: 'signature' }), undefined);
  assert.deepEqual(packageSource({ kind: 'local', verification: 'signature' }), { kind: 'local' });
});

test('the exact selected VSIX gets a private file, registry signature and digest', async t => {
  const { catalog, calls } = setup(t, [release('1.0.0', 'linux-x64')]);
  const result = await catalog.downloadVsix(await catalog.latestMetadata(id));
  assert.equal(calls.filter(c => c.pathname.includes('query')).length, 1);
  assert.match(calls[1].pathname, /linux-x64\/1\.0\.0\/file\//);
  assert.deepEqual(result.source, { kind: 'open-vsx', verification: 'signature', targetPlatform: 'linux-x64', preRelease: false });
  assert.equal(result.sha256, digest);
  assert.deepEqual(fs.readFileSync(result.file), bytes);
  if (process.platform !== 'win32') assert.equal(fs.statSync(result.file).mode & 0o777, 0o600);
});

test('a published proof must verify and an incomplete signature cannot downgrade to digest-only', async t => {
  for (const [edit, overrides] of [
    [{}, { '.sha256': '0'.repeat(64) }], [{}, { '.sigzip': signature(Buffer.from('otro contenido')) }],
    [{}, { '.sigzip': 'invalid' }], [{}, { [keyUrl]: 'invalid' }],
    [{ publicKey: undefined }, {}], [{ signature: undefined }, {}],
    [{ publicKey: origin + '/api/Example/wrong' }, {}],
    [{ download: release('2.0.0').files.download }, {}],
  ]) {
    const row = release();
    Object.assign(row.files, edit);
    const { catalog, dir } = setup(t, [row], overrides);
    await assert.rejects(catalog.downloadVsix(await catalog.latestMetadata(id)), { code: 'integrity-failed' });
    assert.deepEqual(fs.readdirSync(dir), []);
  }
});

test('the stored provenance distinguishes a digest from an unverified package', async t => {
  for (const hasDigest of [true, false]) {
    const row = release();
    delete row.files.signature;
    delete row.files.publicKey;
    if (!hasDigest) delete row.files.sha256;
    const { catalog } = setup(t, [row]);
    const result = await catalog.downloadVsix(await catalog.latestMetadata(id));
    assert.equal(result.source.verification, hasDigest ? 'sha256' : 'unverified');
  }
});

test('registry traffic is bounded, credential-free and limited to the registry and its HTTPS CDN', async () => {
  const source = origin + '/api/example';
  assert.throws(() => new RegistryHttp(fetch, 'http://example.org'));
  for (const target of ['https://other.example/example', 'https://me@open-vsx.org/api/a',
    'http://open-vsx.org/api/a', 'https://open-vsx.org:4040/api/a', 'file:///a', '/sign-in']) {
    let count = 0;
    const http = new RegistryHttp(async () => {
      count++;
      return new Response(null, { status: 302, headers: { location: target } });
    });
    await assert.rejects(http.bytes(source, 10), { code: 'download-failed' });
    assert.equal(count, 1);
  }
  const cdn = 'https://openvsx.eclipsecontent.org/path/a';
  const http = new RegistryHttp(async url => url === cdn ? new Response('ok') : Response.redirect(cdn));
  assert.equal(await http.text(source, 2), 'ok');
  await assert.rejects(http.bytes(cdn, 2), { code: 'download-failed' });
  await assert.rejects(http.bytes(source, 1), /tamaño/);
  await assert.rejects(new RegistryHttp(async () => Response.redirect(source)).bytes(source, 1), /redirecciones/);
  const partial = new RegistryHttp(async () => new Response('abc', { status: 206 }));
  await assert.rejects(partial.bytes(source, 10), /206/);
  const oversized = new RegistryHttp(async () => new Response('a', { headers: { 'Content-Length': '100' } }));
  await assert.rejects(oversized.bytes(source, 5), /tamaño/);
  const slow = new RegistryHttp((_url, { signal }) =>
    new Promise((_ok, reject) => signal.addEventListener('abort', () => reject(Error('cancelled')))));
  await assert.rejects(slow.bytes(source, 5, 10), /tardó/);
});

test('search offsets account for duplicated or malformed results even if the server echoes zero', async () => {
  let request;
  const catalog = new OpenVsxCatalog({ fetchImpl: async input => {
    request = new URL(input).searchParams;
    const extension = release();
    return Response.json({ offset: 0, totalSize: 18, extensions: [extension, null, extension,
      release('2.0.0', 'universal', { namespace: 'another', files: { icon: 'https://elsewhere.invalid/a.png' } })] });
  } });
  const result = await catalog.search('  espacio & más  ', 4, 8);
  assert.equal(request.get('offset'), '8');
  assert.equal(request.get('query'), 'espacio & más');
  assert.equal(request.get('size'), '4');
  assert.equal(result.total, 18);
  assert.equal(result.nextOffset, 12);
  assert.deepEqual(result.extensions.map(ext => ext.id), ['example.ink', 'another.ink']);
  assert.equal(result.extensions[1].iconUrl, null);
  assert.equal((await catalog.search('', 999, 14)).nextOffset, null);
  assert.equal(request.get('size'), '50');
  assert.equal(request.has('query'), false);
});

test('details show the requested version, filter links and only read a README belonging to that release', async t => {
  const current = release('2.0.0', 'universal', { engines: { vscode: '^2.0.0' } });
  const compatible = release('1.5.0', 'universal', {
    repository: 'https://example.org/ink', homepage: 'file:///bad', bugs: 'https://someone@example.org',
    tags: ['ink', null, '__private'], dependencies: ['example.paint'], bundledExtensions: ['example.tools'],
  });
  compatible.files.readme = origin + '/api/Example/ink/1.5.0/file/readme.md';
  current.files.readme = compatible.files.readme;
  const { catalog, calls } = setup(t, [current, compatible], { 'readme.md': '# Documentación' });
  const detail = await catalog.detail(id);
  assert.equal(detail.version, '1.5.0');
  assert.equal(detail.readme, '# Documentación');
  assert.equal(detail.repository, 'https://example.org/ink');
  assert.equal(detail.homepage, null);
  assert.equal(detail.bugs, null);
  assert.deepEqual(detail.tags, ['ink']);
  assert.deepEqual(detail.extensionDependencies, ['example.paint']);
  assert.deepEqual(detail.extensionPack, ['example.tools']);
  const other = await catalog.detail(id, '2.0.0');
  assert.equal(other.version, '2.0.0');
  assert.equal(other.readme, null);
  assert.equal(calls.length, 2);
  await assert.rejects(catalog.detail(id, '0.0.1'), { code: 'not-found' });
  const oversized = setup(t, [compatible], { 'readme.md': 'a'.repeat(512 * 1024 + 1) });
  assert.equal((await oversized.catalog.detail(id)).readme, null);
});
