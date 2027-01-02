import fs from 'node:fs';

const areas = {
  'Tienda y paquetes': 'extension-updates json-extension-registry malicious-packages manifest-reader open-vsx package-store recommendations zip-reader',
  'Proceso y comunicación': 'activation buffered-startup-event command-dispatcher extension-health extension-host extension-runtime local-modules host-session host-status rpc-broker utility-launcher vscode-api',
  'Confianza y permisos': 'authentication extension-links safe-mode secrets workspace-trust',
  'Configuración y documentos': 'configuration claude-defaults java-defaults documents document-features editor-sync host-configuration workspace-edit workspace-files workspace-fs',
  'Lenguajes y diagnósticos': 'diagnostics grammars json-schemas language-actions language-providers navigation semantic-tokens',
  'Vistas y acciones': 'commands-keybindings contribution-readers contribution-registry decorations editor-menu file-icons menus product-icons scm trees window-ui',
  'Terminal, tareas, pruebas y depuración': 'dap-session debug-api debug-compounds debug-points project-tasks task-problems tasks terminals testing',
  'Vistas web, editores y cuadernos': 'custom-editors notebook-registry notebooks webview-history webviews',
  'Worker y documentos virtuales': 'browser-host host-placement routed-host virtual-documents virtual-files',
  'SSH': 'remote-file-system-observer remote-permissions ssh-adapter ssh-host ssh-profile',
  'Entradas generadas': 'generated-inputs',
};
const groups = new Map();
for (const [area, names] of Object.entries(areas)) {
  for (const name of names.split(' ')) {
    if (groups.has(name)) throw new Error('Grupo de prueba duplicado para ' + name);
    groups.set(name, area);
  }
}

const portable = new Set((
  'activation buffered-startup-event command-dispatcher contribution-registry dap-session debug-api diagnostics ' +
  'extension-health generated-inputs host-session host-status language-actions manifest-reader notebook-registry ' +
  'remote-permissions rpc-broker safe-mode task-problems testing zip-reader'
).split(' '));

export const smoke = {
  activation: 'Activación y compatibilidad de módulos',
  quick: 'Controles de entrada persistentes',
  submenus: 'Submenús y acciones sobre archivos',
  settings: 'Ajustes por lenguaje',
  symbols: 'Símbolos de proyecto y jerarquías',
  windows: 'Extensiones en dos ventanas',
  typescript: 'Lenguaje TypeScript',
  schemas: 'Validación JSON', 'project-tasks': 'Tareas de proyecto',
  coverage: 'Cobertura de pruebas',
  'split-editor': 'Editor dividido',
  'debug-sessions': 'Puntos de interrupción y sesiones de depuración',
  'debug-tasks': 'Tareas antes y después de depurar',
  'debug-compounds': 'Conjuntos y sesiones hijas de depuración',
  execution: 'Tareas, pruebas y depuración', webviews: 'Vistas web', recovery: 'Restauración de paneles',
  editors: 'Editores personalizados', notebooks: 'Cuadernos', browser: 'Web Worker',
  mounts: 'Carpetas virtuales',
  virtual: 'Documentos virtuales', marketplace: 'Tienda y perfiles', health: 'Diagnóstico y recuperación',
};

function files(dir) {
  return fs.readdirSync('tests/' + dir).filter(file => file.endsWith('.test.cjs')).sort()
    .map(file => 'tests/' + dir + '/' + file);
}

export function group(file) {
  if (file.startsWith('tests/editor/')) return 'Editor y empaquetado';
  const name = file.split('/').pop().replace(/\.test\.cjs$/, '');
  return groups.get(name) ?? 'Otros contratos';
}

export function suiteFiles(suite) {
  const extensions = files('extensions');
  const editor = files('editor');
  switch (suite) {
    case 'all': return [...extensions, ...editor];
    case 'extensions': return extensions;
    case 'remote': return [...extensions.filter(file => group(file) === 'SSH'), 'tests/editor/ssh-paths.test.cjs'];
    case 'portable': return extensions.filter(file => portable.has(file.split('/').pop().replace(/\.test\.cjs$/, '')));
    case 'stress': return ['tests/extensions/generated-inputs.test.cjs', 'tests/extensions/rpc-broker.test.cjs'];
    default: throw new Error('Grupo de pruebas desconocido.');
  }
}
