const api = require('vscode');

exports.activate = context => {
  const js = { languageId: 'javascript' }, ts = { languageId: 'typescript' };
  const read = scope => api.workspace.getConfiguration('sample', scope);
  const changed = [];
  context.subscriptions.push(
    api.workspace.onDidChangeConfiguration(event => {
      changed.push([js, ts].map(scope => event.affectsConfiguration('sample.width', scope)));
    }),
    api.commands.registerCommand('fixture.settings.state', () => {
      const doc = api.window.activeTextEditor?.document;
      return {
        general: read().get('width'), js: read(js).width, ts: read(ts).get('width'),
        doc: doc && read(doc).width, uri: doc && read(doc.uri).get('width'),
        inspect: read(js).inspect('width'), changed,
      };
    }),
    api.commands.registerCommand('fixture.settings.write', value =>
      read(js).update('width', value === null ? undefined : value, api.ConfigurationTarget.Workspace, true)),
  );
};
