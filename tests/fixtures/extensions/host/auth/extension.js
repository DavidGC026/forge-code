const vscode = require('vscode');
exports.activate = context => {
  const changes = new vscode.EventEmitter();
  let next = 1;
  const account = scopes => {
    const id = String(next++);
    return { id, accessToken: 'fixture-' + id, scopes, account: { id, label: 'Cuenta ' + id } };
  };
  let sessions = [account(['leer']), account(['leer'])];
  const provider = {
    onDidChangeSessions: changes.event,
    async getSessions(scopes) {
      return sessions.filter(s => !scopes || JSON.stringify(scopes) === JSON.stringify(s.scopes));
    },
    async createSession(scopes) {
      const session = account(scopes);
      sessions.push(session);
      changes.fire({ added: [session] });
      return session;
    },
    async removeSession(id) {
      const removed = sessions.filter(s => s.id === id);
      sessions = sessions.filter(s => s.id !== id);
      changes.fire({ removed });
    },
  };
  context.subscriptions.push(changes, vscode.authentication.registerAuthenticationProvider(
    'demo-auth', 'Cuentas de ensayo', provider, { supportsMultipleAccounts: true }));
};
