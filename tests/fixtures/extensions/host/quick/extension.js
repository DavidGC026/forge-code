const { window, commands, QuickInputButtons, ThemeIcon } = require('vscode');
exports.activate = context => {
  const report = [];
  context.subscriptions.push(commands.registerCommand('quick.report', () => report.slice()),
    commands.registerCommand('quick.open', () => {
      const input = window.createInputBox();
      const pick = window.createQuickPick();
      context.subscriptions.push(input, pick);
      input.ignoreFocusOut = pick.ignoreFocusOut = true;
      input.title = pick.title = 'Guardar informe';
      input.step = 1;
      pick.step = input.totalSteps = pick.totalSteps = 2;
      input.prompt = 'Nombre del informe';
      input.value = 'Nombre';
      input.onDidChangeValue(value => { input.validationMessage = value.length < 3 ? 'Muy corto' : undefined; });
      input.onDidAccept(() => {
        input.hide();
        pick.placeholder = 'Destino de ' + input.value;
        pick.show();
      });
      const button = { iconPath: new ThemeIcon('pin'), tooltip: 'Fijar destino' };
      const first = { label: 'Local', buttons: [button], hidden() {} };
      const second = { label: 'Remoto', description: 'SSH', id: 55 };
      pick.items = [first, second];
      pick.buttons = [QuickInputButtons.Back];
      pick.matchOnDescription = true;
      pick.onDidTriggerButton(action => {
        if (action === QuickInputButtons.Back) { pick.hide(); input.show(); }
      });
      pick.onDidTriggerItemButton(e => {
        if (e.button === button && e.item === first) { report.push('pin'); pick.activeItems = [second]; }
      });
      pick.onDidChangeValue(value => { pick.title = value ? 'Filtro ' + value : 'Guardar informe'; });
      pick.onDidAccept(() => {
        if (pick.selectedItems[0] === second) report.push(input.value, second.id);
        pick.dispose();
        input.dispose();
      });
      input.show();
      return 'abierto';
    }));
};
