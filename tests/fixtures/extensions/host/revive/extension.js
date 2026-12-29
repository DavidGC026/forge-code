'use strict';
const vscode = require('vscode');

exports.activate = context => {
  const type = 'fixture.revive';
  const log = { restored: [], received: [] };
  function render(panel) {
    context.subscriptions.push(panel);
    const view = panel.webview;
    view.options = { enableScripts: true, localResourceRoots: [] };
    view.onDidReceiveMessage(value => {
      log.received.push(value);
      panel.title = 'Libreta ' + value;
    });
    view.html = '<!doctype html><html lang="es"><meta charset="utf-8"><style>' +
      'body { background: #191b20; color: #d9dce3; font: 14px system-ui; padding: 30px }</style>' +
      '<h1>Libreta</h1><output></output><script nonce="' + view.cspNonce + '">' +
      'const api=acquireVsCodeApi(); const n=(api.getState()?.count||0)+1;' +
      'api.setState({count:n,note:"borrador-de-prueba"});' +
      'document.querySelector("output").textContent="Visita "+n;api.postMessage(n);</script></html>';
  }
  context.subscriptions.push(
    vscode.window.registerWebviewPanelSerializer(type, {
      async deserializeWebviewPanel(panel, state) {
        log.restored.push(state);
        render(panel);
      },
    }),
    vscode.commands.registerCommand('fixture.revive.report', () => log),
    vscode.commands.registerCommand('fixture.revive.open', () => {
      render(vscode.window.createWebviewPanel(type, 'Libreta', 1));
      return true;
    })
  );
};
