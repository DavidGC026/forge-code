'use strict';
class MemoryFiles {
  constructor(api) {
    this.api = api;
    this.error = api.FileSystemError;
    this.changes = new api.EventEmitter();
    this.onDidChangeFile = this.changes.event;
    this.count = 0;
    this.clock = 1000;
    this.nodes = new Map([
      ['/', null], ['/proyecto', null], ['/proyecto/datos', null],
      ['/proyecto/saludo.txt', new TextEncoder().encode('hola en memoria')],
      ['/proyecto/datos/año #1.txt', new TextEncoder().encode('café')],
      ['/proyecto/bloqueado.txt', new TextEncoder().encode('solo lectura')],
      ['/secreto.txt', new TextEncoder().encode('fuera del montaje')],
    ]);
  }
  watch(uri, options) {
    if (!options.recursive) throw this.error.Unavailable(uri);
    this.count++;
    return new this.api.Disposable(() => { this.count--; });
  }
  get(uri) {
    if (!this.nodes.has(uri.path)) throw this.error.FileNotFound(uri);
    return this.nodes.get(uri.path);
  }
  stat(uri) {
    const entry = this.get(uri);
    return { type: entry ? this.api.FileType.File : this.api.FileType.Directory, size: entry?.length || 0,
      mtime: this.clock, ctime: 1, permissions: uri.path.endsWith('/bloqueado.txt') ? this.api.FilePermission.Readonly : 0 };
  }
  readFile(uri) {
    const contents = this.get(uri);
    if (!contents) throw this.error.FileIsADirectory(uri);
    return contents;
  }
  readDirectory(uri) {
    if (this.get(uri)) throw this.error.FileNotADirectory(uri);
    const base = uri.path === '/' ? '/' : uri.path + '/';
    const result = [];
    for (const [name, contents] of this.nodes) {
      const path = name.slice(base.length);
      if (name.startsWith(base) && path && !path.includes('/'))
        result.push([path, contents ? this.api.FileType.File : this.api.FileType.Directory]);
    }
    return result;
  }
  emit(uri, type) {
    this.clock++;
    this.changes.fire([{ uri, type }]);
  }
  createDirectory(uri) {
    if (this.nodes.has(uri.path)) throw this.error.FileExists(uri);
    this.nodes.set(uri.path, null);
    this.emit(uri, this.api.FileChangeType.Created);
  }
  writeFile(uri, contents, { create, overwrite }) {
    const exists = this.nodes.has(uri.path);
    if (!exists && !create) throw this.error.FileNotFound(uri);
    if (exists && !overwrite) throw this.error.FileExists(uri);
    this.nodes.set(uri.path, contents);
    this.emit(uri, exists ? this.api.FileChangeType.Changed : this.api.FileChangeType.Created);
  }
  delete(uri) {
    if (!this.get(uri) && this.readDirectory(uri).length) throw this.error.NoPermissions(uri);
    this.nodes.delete(uri.path);
    this.emit(uri, this.api.FileChangeType.Deleted);
  }
  copy(uri, target, { overwrite }) {
    this.writeFile(target, this.readFile(uri), { create: true, overwrite });
  }
  rename(uri, target, options) {
    this.copy(uri, target, options);
    this.delete(uri);
  }
}
exports.MemoryFiles = MemoryFiles;
exports.activate = function (context) {
  const api = require('vscode');
  const provider = new MemoryFiles(api);
  const uri = api.Uri.parse('memlab:/proyecto/saludo.txt');
  const registration = api.workspace.registerFileSystemProvider('memlab', provider, { isCaseSensitive: true });
  context.subscriptions.push(registration,
    api.commands.registerCommand('fixture.memory.external', text => {
      provider.writeFile(uri, new TextEncoder().encode(text), { create: true, overwrite: true });
    }),
    api.commands.registerCommand('fixture.memory.state', () => ({
      value: new TextDecoder().decode(provider.readFile(uri)), watchers: provider.count,
    })),
    api.commands.registerCommand('fixture.memory.dispose', () => registration.dispose()));
};
