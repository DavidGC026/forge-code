const vscode = require('vscode');

exports.activate = context => {
  const root = vscode.workspace.workspaceFolders?.[0]?.uri;
  if (!root) return;
  const source = vscode.scm.createSourceControl('drafts', 'Borradores', root);
  const changed = source.createResourceGroup('changed', 'Por revisar');
  const reviewed = source.createResourceGroup('reviewed', 'Revisados');
  reviewed.hideWhenEmpty = true;
  const draft = {
    resourceUri: vscode.Uri.joinPath(root, 'borrador.txt'), contextValue: 'draft',
    decorations: { tooltip: 'Abrir borrador', iconPath: new vscode.ThemeIcon('edit') },
  };
  changed.resourceStates = [draft];
  source.quickDiffProvider = { provideOriginalResource: () => vscode.Uri.joinPath(root, 'anterior.txt') };
  source.inputBox.placeholder = 'Nota de revisión';
  source.acceptInputCommand = { title: 'Guardar nota', command: 'fixture.scm.submit', arguments: [source] };
  source.statusBarCommands = [{ title: '$(refresh) Restaurar', command: 'fixture.scm.restore' }];
  const notes = [];
  const register = (id, callback) => context.subscriptions.push(vscode.commands.registerCommand('fixture.scm.' + id, callback));
  register('submit', target => {
    if (target !== source) throw new Error('Proveedor distinto');
    notes.push(vscode.scm.inputBox.value);
    target.inputBox.value = '';
    changed.label = 'Por revisar · ' + notes.length + ' nota';
  });
  register('review', file => {
    if (file !== draft) return;
    reviewed.resourceStates = [{ ...file, contextValue: 'done', decorations: { strikeThrough: true, faded: true } }];
    changed.resourceStates = [];
  });
  register('restore', () => { reviewed.resourceStates = []; changed.resourceStates = [draft]; });
  register('report', () => ({ notes, value: source.inputBox.value, reviewed: reviewed.resourceStates.length }));
  register('hide', () => source.dispose());
  context.subscriptions.push(source);
};
