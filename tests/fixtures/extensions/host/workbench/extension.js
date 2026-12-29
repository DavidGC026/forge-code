const vscode = require('vscode');

exports.activate = context => {
  const { window, commands, env } = vscode;
  const out = window.createOutputChannel('Resultados');
  const items = [
    { label: 'Archivos', kind: vscode.QuickPickItemKind.Separator },
    { label: 'Datos', description: 'norte', key: 42, picked: true },
    { label: 'Datos', description: 'sur', key: 73, internal() {} },
    { label: 'Resumen', detail: 'Solo el total', key: 10 },
  ];
  context.subscriptions.push(out,
    commands.registerCommand('fixture.pick', async () => {
      const selection = await window.showQuickPick(Promise.resolve(items), {
        canPickMany: true, matchOnDescription: true, title: 'Exportar informe',
        placeHolder: 'Filtra por nombre o región', onDidSelectItem: item => out.appendLine('Vista ' + item.key),
      });
      if (!selection) return 'cancelado';
      const name = await window.showInputBox({
        title: 'Exportar informe', prompt: 'Nombre del informe', value: 'Informe',
        validateInput: async value => value.trim().length < 3 ? 'Escribe al menos 3 caracteres' : undefined,
      });
      if (!name) return 'cancelado';
      const result = selection.filter(x => items.includes(x)).map(x => x.key);
      out.appendLine(name + ' / ' + result.join(', '));
      out.show(true);
      return result;
    }),
    commands.registerCommand('fixture.progress', () =>
      window.withProgress({ title: 'Revisando archivos', location: vscode.ProgressLocation.Notification, cancellable: true },
        (progress, token) => new Promise(resolve => {
          progress.report({ increment: 25, message: '1 de 4' });
          const timer = setTimeout(() => resolve('terminado'), 15000);
          token.onCancellationRequested(() => { clearTimeout(timer); resolve('cancelado'); });
        }))),
    commands.registerCommand('fixture.clipboard', async () => {
      try {
        await env.clipboard.writeText('forge-prueba');
        return await env.clipboard.readText() === 'forge-prueba' ? 'correcto' : 'distinto';
      } catch { return 'denegado'; }
    })
  );
};
