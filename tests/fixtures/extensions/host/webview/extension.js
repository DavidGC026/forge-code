'use strict';
const vscode = require('vscode');

exports.activate = function (context) {
  let current;
  const log = { messages: [], events: [], commands: [], disposed: 0 };
  const register = (name, run) => context.subscriptions.push(vscode.commands.registerCommand('fixture.webview.' + name, run));
  register('report', () => log);
  register('send', value => current.webview.postMessage(value));
  register('choose', value => { log.commands.push(value); });
  register('open', (scripts = true, retain = false) => {
    const root = vscode.Uri.joinPath(context.extensionUri, 'media');
    const panel = vscode.window.createWebviewPanel('fixture.webview', 'Muestras', vscode.ViewColumn.One, {
      enableScripts: scripts, retainContextWhenHidden: retain, localResourceRoots: [root],
      enableCommandUris: ['fixture.webview.choose'],
    });
    current = panel;
    context.subscriptions.push(panel);
    panel.onDidDispose(() => { log.disposed++; });
    panel.onDidChangeViewState(({ webviewPanel }) => { log.events.push([webviewPanel.active, webviewPanel.visible]); });
    const web = panel.webview;
    web.onDidReceiveMessage(value => {
      log.messages.push(value);
      if (value.kind === 'ready') panel.title = 'Muestras · ' + value.count;
    });
    const media = name => web.asWebviewUri(vscode.Uri.joinPath(root, name)).toString();
    web.html = '<!doctype html><html lang="es"><head><meta charset="utf-8">' +
      '<link rel="stylesheet" href="' + media('base.css') + '"></head><body>' +
      '<main><p>FORGE / LAB</p><h1>Muestras</h1><output>Vista estática</output>' +
      '<div><a href="command:fixture.webview.choose?%5B7%5D">Elegir</a>' +
      '<a href="https://example.invalid/sample">Enlace de prueba</a></div></main>' +
      '<script>window.unapproved = true;</script>' +
      '<script nonce="' + web.cspNonce + '">window.authorized = true;</script>' +
      '<script src="' + media('vista local.js') + '"></script></body></html>';
    return web.postMessage({ copy: 'recibido' });
  });
};
