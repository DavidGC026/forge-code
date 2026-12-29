'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { displayPath, resourceName, joinPath, resolveWorkspacePath, dirname } = require('../../src/store/utils/editorPaths.ts');

test('carpetas y pestañas SSH muestran nombres legibles manteniendo la dirección para E/S', () => {
  const folder = 'ssh://dev%40lab/área%20de%20pruebas';
  const file = joinPath(folder, 'título 100% #1.txt');
  assert.equal(file, folder + '/t%C3%ADtulo%20100%25%20#1.txt');
  assert.equal(resourceName(dirname(file)), 'área de pruebas');
  assert.equal(resourceName(file), 'título 100% #1.txt');
  assert.equal(resourceName(joinPath(folder, '%20')), '%20');
  assert.equal(displayPath('ssh://lab/uno%20dos'), 'ssh://lab/uno dos');
  assert.equal(resolveWorkspacePath(folder, file), file);
  assert.equal(resolveWorkspacePath(folder, 'carpeta con espacios/demo.js'), folder + '/carpeta%20con%20espacios/demo.js');
  assert.equal(resourceName('ssh://lab/f%'), 'f%');
  assert.equal(resourceName('C:\\tmp\\costo%20'), 'costo%20');
  assert.equal(resourceName('/home/equipo%20/'), 'equipo%20');
  assert.equal(joinPath('/home', 'carpeta í'), '/home/carpeta í');
});
