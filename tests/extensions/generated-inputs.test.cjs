'use strict';
// Reproducible property checks of the in-repo codecs. Small by default.
// FORGE_CHECK_SEED selects another sequence, FORGE_CHECK_ROUNDS sets its length.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseJsonc } = require('../../dist-electron/extensions/infrastructure/jsonc.js');
const { isRpcEnvelope, RPC_PROTOCOL_VERSION } = require('../../dist-electron/extensions/domain/rpc-protocol.js');
const { readZipEntries, ZipError } = require('../../dist-electron/zip.js');
const { createStoredZip } = require('./helpers/stored-zip.cjs');

const seed = Number(process.env.FORGE_CHECK_SEED ?? 20261229);
const rounds = Number(process.env.FORGE_CHECK_ROUNDS ?? 128);
assert.ok(Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff);
assert.ok(Number.isSafeInteger(rounds) && rounds >= 1 && rounds <= 10000);

function cases(check) {
  let current = seed;
  const random = max => {
    current = (Math.imul(current, 1664525) + 1013904223) >>> 0;
    return Math.floor((current / 0x100000000) * max);
  };
  for (let i = 0; i < rounds; i++) {
    try { check(random, i); }
    catch (cause) { throw new Error('FORGE_CHECK_SEED=' + seed + ' · caso ' + (i + 1), { cause }); }
  }
}

test('JSONC conserva datos de JSON con comentarios, escapes y comas finales', () => {
  const tokens = [' ', '/', '/*', '*/', 'https://a.b', '"', '\\', 'á', ',}', ',]', '\r', '\n', '漢字', '🙂'];
  cases(random => {
    const word = () => Array.from({ length: random(32) }, () => tokens[random(tokens.length)]).join('');
    const obj = { name: word(), [word()]: [word(), random(100), false], details: { nested: word() } };
    assert.deepEqual(parseJsonc(JSON.stringify(obj)), obj);
    const body = Object.entries(obj).map(([k, v]) =>
      JSON.stringify(k) + '/**/: // comentario\r' + JSON.stringify(v)).join(',\n');
    assert.deepEqual(parseJsonc('\uFEFF{ /* cabecera */ ' + body + ', // separación\n}'), obj);
  });
  for (const invalid of ['{} /*', '{"a":2/**/3}', '{"a":tr/*c*/ue}', '{,}', '{"a":[,]}'])
    assert.throws(() => parseJsonc(invalid), SyntaxError);
});

test('VSIX conserva nombre y bytes de archivos sintéticos, con o sin compresión', () => {
  cases((random, i) => {
    const input = [
      { name: 'extension/package.json', data: Buffer.from(JSON.stringify({ name: 'test-' + i })) },
      ...Array.from({ length: 1 + random(4) }, (_, n) => ({
        name: 'extension/carpeta á/' + n + '.bin', deflate: !!random(2),
        data: Buffer.from(Array.from({ length: random(384) }, () => random(256))),
      })),
    ];
    const bytes = createStoredZip(input);
    const output = readZipEntries(bytes, input.length);
    assert.equal(output.length, input.length);
    for (let index = 0; index < input.length; ++index) {
      const entry = output[index];
      assert.equal(entry.name, input[index].name);
      assert.equal(entry.size, input[index].data.length);
      assert.deepEqual(entry.getData(1024), input[index].data);
    }
    assert.throws(() => readZipEntries(bytes, input.length - 1), ZipError);
    // An incomplete final record cannot be accepted as a complete package.
    assert.throws(() => readZipEntries(bytes.subarray(0, bytes.length - 1 - random(16))), ZipError);
  });
});

test('RPC mantiene los límites del protocolo después de serializar los mensajes', () => {
  const kinds = ['event', 'request', 'response', 'error'];
  const invalid = [0.5, -1, 2 ** 53, false, '1', [], {}, null, Infinity, NaN];
  cases(random => {
    const kind = kinds[random(kinds.length)];
    const envelope = { v: RPC_PROTOCOL_VERSION, id: kind === 'event' ? 0 : 1 + random(1e6),
      gen: random(1e6), kind, method: 'family.test' + random(1000), payload: null };
    assert.ok(isRpcEnvelope(JSON.parse(JSON.stringify(envelope))));
    const bad = invalid[random(invalid.length)];
    for (const key of ['id', 'gen', 'parentId']) assert.equal(isRpcEnvelope({ ...envelope, [key]: bad }), false);
    for (const method of ['not valid', '\n', 'x'.repeat(257)]) assert.equal(isRpcEnvelope({ ...envelope, method }), false);
    assert.equal(isRpcEnvelope({ ...envelope, extensionId: 'x'.repeat(257) }), false);
  });
});
