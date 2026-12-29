const vscode = require('vscode');
exports.activate = context => {
  const api = vscode.window;
  const stats = { open: [], active: [], exit: [], input: 0, sized: 0, disposed: 0 };
  const command = (id, callback) => context.subscriptions.push(vscode.commands.registerCommand('fixture.term.' + id, callback));
  context.subscriptions.push(
    api.onDidOpenTerminal(t => stats.open.push(t.name)),
    api.onDidCloseTerminal(t => stats.exit.push([t.name, t.exitStatus.code, t.exitStatus.reason])),
    api.onDidChangeActiveTerminal(t => stats.active.push(t?.name ?? null)),
    api.onDidChangeTerminalState(t => { if (t.state.isInteractedWith) stats.input++; }),
  );
  command('stats', () => ({ ...stats, tabs: api.terminals.map(t => t.name), current: api.activeTerminal?.name }));
  command('close', () => api.terminals.forEach(t => t.dispose()));
  command('fast', async () => {
    const term = api.createTerminal({
      name: 'Salida breve', shellPath: '/bin/sh', shellArgs: ['-c', 'echo "ensayo-$MUESTRA"; exit 6'], env: { MUESTRA: 'local' },
    });
    term.show(true);
    return !!await term.processId;
  });
  command('shell', async () => {
    const term = api.createTerminal('Consola Forge', '/bin/sh');
    term.show();
    term.sendText('echo "respuesta-$((10+2))"');
    return !!await term.processId;
  });
  command('custom', async () => {
    const data = new vscode.EventEmitter(), exit = new vscode.EventEmitter(), rename = new vscode.EventEmitter();
    const term = api.createTerminal({
      name: 'Canal local',
      pty: {
        onDidWrite: data.event, onDidClose: exit.event, onDidChangeName: rename.event,
        open() { data.fire('Listo para comprobar\r\n'); rename.fire('Comprobador'); },
        handleInput(text) {
          if (text.includes('!')) exit.fire(4);
          else data.fire('eco ' + text.toUpperCase() + '\r\n');
        },
        setDimensions() { stats.sized++; },
        close() { stats.disposed++; data.dispose(); exit.dispose(); rename.dispose(); },
      },
    });
    term.show();
    return (await term.processId) === undefined;
  });
};
