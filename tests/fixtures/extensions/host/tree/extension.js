const vscode = require('vscode');

exports.activate = context => {
  const change = new vscode.EventEmitter();
  const stats = { roots: 0, branches: 0, selected: [], checked: [], visible: [], expanded: [], runs: 0 };
  let inspect = true;
  void vscode.commands.executeCommand('setContext', 'checks.inspect', inspect);
  const root = { label: 'Pruebas del proyecto' };
  const checks = ['Formato', 'Tipos', 'Compilación'].map(label => ({ label, ready: false }));
  const view = vscode.window.createTreeView('forge.checks', {
    canSelectMany: true,
    showCollapseAll: true,
    treeDataProvider: {
      onDidChangeTreeData: change.event,
      getParent: item => item === root ? undefined : root,
      getChildren(element) {
        if (!element) { stats.roots++; return [root]; }
        stats.branches++;
        return checks;
      },
      getTreeItem(element) {
        const item = new vscode.TreeItem(element.label, element === root ? 1 : 0);
        item.id = element.label;
        item.description = element === root ? '3 pasos' : element.ready ? 'Correcto' : 'Pendiente';
        item.iconPath = new vscode.ThemeIcon(element === root ? 'folder' : element.ready ? 'pass' : 'circle-outline');
        if (element === root) item.checkboxState = element.ready ? 1 : 0;
        if (element !== root) {
          item.contextValue = 'task';
          item.checkboxState = element.ready ? 1 : 0;
          item.command = { title: 'Comprobar', command: 'fixture.tree.check', arguments: [element] };
        }
        return item;
      },
    },
  });
  view.description = 'Local';
  view.badge = { value: 3, tooltip: '3 verificaciones' };
  context.subscriptions.push(
    change, view,
    view.onDidChangeVisibility(e => stats.visible.push(e.visible)),
    view.onDidChangeSelection(e => stats.selected.push(e.selection.map(v => v.label))),
    view.onDidExpandElement(e => stats.expanded.push(e.element.label)),
    view.onDidChangeCheckboxState(e => {
      for (const [item, value] of e.items) {
        stats.checked.push([item.label, value]);
        item.ready = value === vscode.TreeItemCheckboxState.Checked;
      }
      change.fire();
    }),
    vscode.commands.registerCommand('fixture.tree.toggle', async () => {
      inspect = !inspect;
      await vscode.commands.executeCommand('setContext', 'checks.inspect', inspect);
    }),
    vscode.commands.registerCommand('fixture.tree.inspect', (row, selection) => {
      if (!checks.includes(row) || !selection.includes(row)) throw new Error('Selección incorrecta');
      stats.inspected = selection.map(item => item.label);
      view.message = 'Inspección de ' + row.label;
    }),
    vscode.commands.registerCommand('fixture.tree.file', uri => {
      if (!(uri instanceof vscode.Uri)) throw new Error('Falta el recurso');
      stats.file = uri.fsPath;
    }),
    vscode.commands.registerCommand('fixture.tree.reveal', async () => {
      await view.reveal(checks[1], { focus: true, select: true });
      return view.selection[0]?.label;
    }),
    vscode.commands.registerCommand('fixture.tree.stats', () => stats),
    vscode.commands.registerCommand('fixture.tree.check', element => {
      if (!checks.includes(element)) throw new Error('Elemento desconocido');
      stats.runs++;
      element.ready = true;
      view.message = 'Se comprobó ' + element.label + '.';
      change.fire();
    }),
    vscode.window.registerTreeDataProvider('forge.checkHistory', {
      getChildren: () => ['Última revisión local'],
      getTreeItem: value => new vscode.TreeItem(value),
    }),
  );
};
