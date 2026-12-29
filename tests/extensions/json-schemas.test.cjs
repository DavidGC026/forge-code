'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { readJsonValidation } = require('../../dist-electron/extensions/domain/json-schema.js');
const { JsonSchemas } = require('../../dist-electron/extensions/infrastructure/json-schemas.js');

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-schema-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'ext');
  fs.mkdirSync(dir);
  const write = (name, schema) => {
    const dest = path.join(dir, name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, typeof schema === 'string' ? schema : JSON.stringify(schema));
  };
  const entry = (...urls) => ({ dir, enabled: true, id: 'test.extension', version: '1.0.0',
    jsonValidation: urls.map(url => ({ url, fileMatch: ['file.json'] })) });
  return { write, entry, dir, reader: new JsonSchemas() };
}

test('JSON rules keep exclusions together and bound manifest input', () => {
  const one = { url: './schema.json', fileMatch: 'one.json' };
  const many = { url: 'x.json', fileMatch: ['*.json', '!foo.json', '*.json'] };
  const invalid = [undefined, [], ['!a'], ['a', '!..'], ['a', '../bad'], ['one.json', 3], '\\', '\0', 'x'.repeat(257), '*'.repeat(9)];
  assert.deepEqual(readJsonValidation([one, many, null, ...invalid.map(fileMatch => ({ ...one, fileMatch })), { fileMatch: 'file' }]),
    [{ ...one, fileMatch: ['one.json'] }, { ...many, fileMatch: ['*.json', '!foo.json'] }]);
  assert.equal(readJsonValidation(Array(80).fill(one)).length, 64);
});

test('private resource names preserve local fragments, nested imports and cycles across files', t => {
  const { write, entry, reader } = setup(t);
  write('res/entry.json', { $id: 'https://outside.invalid/a', $ref: '../types.jsonc#/definitions/mode' });
  write('types.jsonc', '{/*local*/"definitions":{"mode":{"$ref":"res/entry.json"},"key":{"$ref":"#/definitions/mode"}},}');
  const owner = entry('./res/entry.json', './types.jsonc');
  const { resources, bindings } = reader.read(owner);
  assert.deepEqual(resources.map(x => x.uri), bindings.map(x => x.uri));
  const [first, second] = resources;
  assert.deepEqual(first.schema, { $ref: second.uri + '#/definitions/mode' });
  assert.equal(second.schema.definitions.mode.$ref, first.uri);
  assert.equal(second.schema.definitions.key.$ref, '#/definitions/mode');
  assert.notEqual(reader.read({ ...owner, version: '2.0' }).resources[0].uri, first.uri);
  assert.equal(reader.read(owner).resources, resources);
  assert.deepEqual(reader.resources([{ ...owner, enabled: false }]), []);
});

test('unavailable or out-of-package imports discard only the affected graph, including symlinks', t => {
  const { write, entry, dir, reader } = setup(t);
  write('../external.json', { description: 'outside' });
  fs.symlinkSync(path.join(dir, '../external.json'), path.join(dir, 'link.json'));
  write('bad.json', { $ref: './inner.json' });
  write('inner.json', { $ref: 'https://json.schemastore.org/unknown' });
  write('good.json', { type: 'number' });
  write('malformed.json', '[1]');
  write('too-big.json', ' '.repeat(1024 * 1024) + '{}');
  write('deep.json', '{"k":'.repeat(68) + '{}' + '}'.repeat(68));
  const { resources, bindings } = reader.read(entry('./bad.json', '../external.json', './link.json', './malformed.json',
    './too-big.json', './deep.json', './missing.json', 'https://example.invalid/a.json', 'https://json.schemastore.org@other.invalid/prettierrc',
    '/etc/external.json', 'C:/data.json', '%2e%2e/external.json', 'file:///data.json', 'good.json'));
  assert.equal(bindings.length, 1);
  assert.deepEqual(resources, [{ uri: bindings[0].uri, schema: { type: 'number' } }]);
});

test('the offline catalogue includes both tool schemas and their shared resources only once', t => {
  const { entry, reader } = setup(t);
  const owner = entry('https://json.schemastore.org/prettierrc', 'https://json.schemastore.org/eslintrc');
  const resources = reader.resources([owner, { ...owner, id: 'test.second' }]);
  assert.deepEqual(resources.map(item => item.uri), ['prettierrc', 'eslintrc', 'partial-eslint-plugins'].map(name => 'forge-schema://store/' + name + '.json'));
  assert.equal(resources[0].schema.definitions.optionsDefinition.properties.printWidth.type, 'integer');
  assert.ok(JSON.stringify(resources[1].schema).includes(resources[2].uri));
});

test('aggregate schema transfer, per-owner bytes and number of resources are bounded', t => {
  const { write, entry, reader } = setup(t);
  for (const name of ['a', 'b', 'c']) write(name + '.json', ' '.repeat(800000) + '{}');
  const owner = entry('a.json', 'b.json', 'c.json');
  assert.equal(reader.read(owner).bindings.length, 2);
  assert.throws(() => reader.resources(Array.from({ length: 12 }, (_, i) => ({ ...owner, id: 'test.e' + i }))), /16 MiB/);
  const names = Array.from({ length: 34 }, (_, i) => 'item-' + i + '.json');
  for (const name of names) write(name, {});
  assert.equal(reader.read({ ...entry(...names), sha256: 'new' }).resources.length, 32);
});
