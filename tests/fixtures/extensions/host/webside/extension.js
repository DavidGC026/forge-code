'use strict';
const vscode = require('vscode');

exports.activate = context => {
  const log = { resolved: [], events: [], visits: [], disposed: [] };
  const views = new Map();
  for (const type of ['fixture.webBook', 'fixture.webMini']) {
    context.subscriptions.push(vscode.window.registerWebviewViewProvider(type, {
      resolveWebviewView(view, _context, token) {
        if (token.isCancellationRequested) return;
        views.set(type, view);
        log.resolved.push(type);
        view.title = type === 'fixture.webBook' ? 'Notas de sesión' : 'Registro';
        view.description = 'Hoy';
        view.badge = { value: 2, tooltip: 'Entradas' };
        view.onDidChangeVisibility(() => log.events.push([type, view.visible]));
        view.onDidDispose(() => { log.disposed.push(type); views.delete(type); });
        const { webview } = view;
        webview.options = { enableScripts: true, localResourceRoots: [] };
        webview.onDidReceiveMessage(record => log.visits.push([type, record]));
        webview.html = '<!doctype html><html lang="es"><meta charset="utf-8">' +
          '<style>body{background:#191b20;color:#d9dce3;font:13px system-ui;margin:15px}' +
          'p{color:#c5a572;font-size:11px;letter-spacing:1px}</style><p>BITÁCORA</p><output></output>' +
          '<script nonce="' + webview.cspNonce + '">' +
          'const api=acquireVsCodeApi(), visit=(api.getState()||0)+1;api.setState(visit);' +
          'document.querySelector("output").textContent="Visita "+visit;api.postMessage(visit);</script></html>';
      },
    }));
  }
  context.subscriptions.push(
    vscode.commands.registerCommand('fixture.webside.report', () => log),
    vscode.commands.registerCommand('fixture.webside.show', type => views.get(type)?.show())
  );
};
