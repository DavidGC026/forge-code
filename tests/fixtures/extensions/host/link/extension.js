const vscode = require('vscode');

exports.activate = context => {
  const events = [];
  context.subscriptions.push(
    vscode.window.registerUriHandler({
      handleUri(uri) {
        events.push({ owner: uri.authority, path: uri.path, query: Boolean(uri.query), fragment: Boolean(uri.fragment) });
      },
    }),
    vscode.commands.registerCommand('fixture.link.state', () => events),
    vscode.commands.registerCommand('fixture.link.open', async value => {
      const uri = await vscode.env.asExternalUri(vscode.Uri.parse(value));
      return vscode.env.openExternal(uri);
    }),
  );
};
