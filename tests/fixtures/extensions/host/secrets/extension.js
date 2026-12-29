const vscode = require('vscode');

exports.activate = context => {
  let changes = 0;
  context.subscriptions.push(context.secrets.onDidChange(() => changes++));
  // Synthetic test values are supplied by the harness and never returned.
  context.subscriptions.push(vscode.commands.registerCommand('fixture.secret', async (action, key, value) => {
    if (action === 'store') await context.secrets.store(key, value);
    if (action === 'delete') await context.secrets.delete(key);
    const read = await context.secrets.get(key);
    return { matches: read === value, missing: read === undefined, changes };
  }));
};
