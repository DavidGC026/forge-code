const vscode = require('vscode');
exports.activate = context => {
  let events = 0;
  context.subscriptions.push(
    vscode.authentication.onDidChangeSessions(e => { if (e.provider.id === 'demo-auth') events++; }),
    vscode.commands.registerCommand('fixture.session', async (scopes = ['leer'], options = {}) => {
      const session = await vscode.authentication.getSession('demo-auth', scopes, options);
      return { label: session?.account.label ?? null, events, received: !!session?.accessToken };
    })
  );
};
