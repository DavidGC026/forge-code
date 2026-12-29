'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createStoredZip } = require('./helpers/stored-zip.cjs');
const { readZipEntries, ZipError } = require('../../dist-electron/zip.js');

const sample = () => createStoredZip([
  { name: 'extension/package.json', data: '{"title":"prueba"}' },
  { name: 'extension/área/note.txt', data: 'Una nota.'.repeat(100), deflate: true },
]);

test('valida entradas STORED y DEFLATE con tope individual y comentario', () => {
  const original = sample();
  const bytes = Buffer.concat([original, Buffer.from('nota')]);
  bytes.writeUInt16LE(4, original.length - 2);
  const entries = readZipEntries(bytes);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].getData().toString(), '{"title":"prueba"}');
  assert.equal(entries[1].name, 'extension/área/note.txt');
  assert.equal(entries[1].getData().toString(), 'Una nota.'.repeat(100));
  assert.throws(() => entries[1].getData(64), ZipError);
  assert.throws(() => readZipEntries(bytes, 1), ZipError);
});

test('todos los prefijos truncados fallan de forma controlada', () => {
  const data = sample();
  for (let size = 0; size < data.length; ++size) assert.throws(() => readZipEntries(data.subarray(0, size)), ZipError);
});

test('rechaza nombres, tamaños, directorios y sumas de comprobación incoherentes', () => {
  const data = sample();
  const directory = data.readUInt32LE(data.length - 6);
  for (const index of [0, 6, 8, 18, 26, 30, 64, directory, directory + 16, directory + 42, data.length - 12]) {
    const copy = Buffer.from(data);
    copy[index] ^= 1;
    assert.throws(() => readZipEntries(copy).forEach(item => item.getData()), ZipError);
  }
});
