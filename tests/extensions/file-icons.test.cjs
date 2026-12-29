'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { FileIconThemeContributionReader } =
  require('../../dist-electron/extensions/infrastructure/icon-theme-contribution-reader.js');
const { FileIcons, resolveFileIcon } = require('../../src/extensions/iconTheme.ts');
const { ColorThemeKind } = require('../../electron/extensions/domain/color-theme.ts');
const fixture = path.join(__dirname, '../fixtures/extensions/host/symbols');
const read = dir => new FileIconThemeContributionReader().read({
  dir, iconThemes: [{ id: 'files', label: 'Test', path: './files.json' }],
})[0];

test('one missing image does not discard a theme, and glyphs can vary by color theme', () => {
  const theme = read(fixture);
  assert.match(theme.fonts[0], /^data:font\/woff;base64,/);
  assert.ok(!JSON.stringify(theme).includes(fixture));
  const file = { name: 'A.TXT' };
  assert.equal(resolveFileIcon(theme, file).glyph, '\ue001');
  assert.equal(resolveFileIcon(theme, file, ColorThemeKind.Light).glyph, '\ue002');
  assert.match(resolveFileIcon(theme, { name: 'work', root: true, expanded: true }), /^data:image\/svg/);
  assert.equal(resolveFileIcon(theme, { name: 'dir', directory: true, expanded: true }).glyph, '\ue002');
  assert.equal(resolveFileIcon(theme, { name: 'dir', directory: true }).glyph, '\ue001');
});

test('per-parent names and compound suffixes have priority, with independent high contrast maps', () => {
  const theme = {
    ...read(fixture),
    definitions: Object.fromEntries(['name', 'file', 'extension', 'compound', 'language', 'contrast'].map(id => [id, id])),
    fileNames: { 'tools/lib.d.ts': 'name', 'lib.d.ts': 'file' }, fileExtensions: { 'd.ts': 'compound', ts: 'extension' },
    languageIds: { demo: 'language' }, highContrast: { fileExtensions: { ts: 'contrast' } },
  };
  assert.equal(resolveFileIcon(theme, { name: 'Lib.d.TS', parent: 'Tools' }), 'name');
  assert.equal(resolveFileIcon(theme, { name: 'LIB.D.TS' }), 'file');
  assert.equal(resolveFileIcon(theme, { name: 'other.d.ts' }), 'compound');
  assert.equal(resolveFileIcon(theme, { name: 'other.ts' }), 'extension');
  assert.equal(resolveFileIcon(theme, { name: 'other.ts' }, ColorThemeKind.HighContrastLight), 'contrast');
  assert.equal(resolveFileIcon(theme, { name: 'other', language: 'demo' }), 'language');
  assert.equal(resolveFileIcon(theme, { name: 'constructor', language: 'demo' }), 'language');
});

test('invalid image resources are skipped individually and association keys compare case-insensitively', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-files-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.copyFileSync(path.join(fixture, 'project.svg'), path.join(dir, 'valid.svg'));
  fs.writeFileSync(path.join(dir, 'large.svg'), 'x'.repeat(33 * 1024));
  if (process.platform !== 'win32') fs.symlinkSync(path.join(fixture, 'project.svg'), path.join(dir, 'link.svg'));
  fs.writeFileSync(path.join(dir, 'files.json'), JSON.stringify({
    iconDefinitions: {
      large: { iconPath: './large.svg' }, outside: { iconPath: '../outside.svg' },
      external: { iconPath: 'https://example.org/a.svg' }, symlink: { iconPath: './link.svg' },
      valid: { iconPath: 'valid.svg' }, unknown: { iconPath: './files.json' },
    }, fileNames: { LICENSE: 'valid' },
  }));
  const theme = read(dir);
  assert.deepEqual(Object.keys(theme.definitions), ['valid']);
  assert.equal(resolveFileIcon(theme, { name: 'license' }), theme.definitions.valid);
  assert.equal(resolveFileIcon(theme, { name: 'nothing' }), null);
});

test('stale and deactivated file icon themes release their font faces', async () => {
  const theme = read(fixture);
  const extension = { enabled: true, themes: [{ id: 'day', uiTheme: 'vs' }], iconThemes: [theme] };
  const loads = [], disposed = [];
  const icons = new FileIcons(() => new Promise(resolve => {
    loads.push(id => resolve({ family: id, dispose() { disposed.push(id); } }));
  }));
  const first = icons.apply([extension], 'files', 'day');
  const second = icons.apply([extension], 'files', 'dark');
  loads[1]('new');
  await second;
  loads[0]('old');
  await first;
  assert.deepEqual(disposed, ['old']);
  assert.equal(icons.snapshot().fonts[0].family, 'new');
  await icons.apply([extension], 'files', 'day');
  assert.equal(icons.snapshot().kind, ColorThemeKind.Light);
  assert.equal(loads.length, 2);
  await icons.apply([{ ...extension, enabled: false }], 'files', 'day');
  assert.deepEqual(disposed, ['old', 'new']);
  assert.equal(icons.snapshot().theme, undefined);
});
