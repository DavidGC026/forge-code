'use strict';
const vscode = require('vscode');

exports.activate = context => {
  const results = { opened: [], text: [], bytes: [], closed: [], edits: 0 };
  let current;
  const owned = item => context.subscriptions.push(item);
  const command = (name, handler) => owned(vscode.commands.registerCommand('fixture.custom.' + name, handler));
  const page = (panel, editable) => {
    const web = panel.webview;
    web.options = { enableScripts: true, localResourceRoots: [] };
    web.html = '<!doctype html><html lang="es"><meta charset="utf-8"><style>body{background:#191b20;' +
      'color:#d9dce3;margin:30px;font:14px system-ui}p{color:#c5a572}pre{font-size:16px}' +
      'button{padding:7px 14px;background:#343740;color:#fff;border:1px solid #515665}</style>' +
      '<p>' + (editable ? 'FICHA' : 'BYTES') + '</p><pre></pre>' +
      (editable ? '<button>Añadir nota</button>' : '') +
      '<script nonce="' + web.cspNonce + '">' +
      'const api=acquireVsCodeApi();document.querySelector("button")?.addEventListener("click",()=>api.postMessage("edit"));' +
      'window.addEventListener("message",e=>{if(e.data?.edit){api.postMessage("edit");return;}document.querySelector("pre").textContent=e.data;api.postMessage({seen:e.data});});' +
      'api.postMessage("ready");</script></html>';
  };
  owned(vscode.window.registerCustomEditorProvider('forge.note', {
    resolveCustomTextEditor(document, panel, token) {
      results.opened.push(['text', document.getText(), document.isDirty]);
      current = panel;
      const publish = () => panel.webview.postMessage(document.getText());
      const listener = vscode.workspace.onDidChangeTextDocument(e => { if (e.document === document) void publish(); });
      panel.onDidDispose(() => { results.closed.push('text'); listener.dispose(); if (current === panel) current = undefined; });
      panel.webview.onDidReceiveMessage(async message => {
        if (token.isCancellationRequested) return;
        if (message === 'ready') await publish();
        if (message?.seen) results.text.push(message.seen);
        if (message === 'edit') {
          const edit = new vscode.WorkspaceEdit();
          edit.insert(document.uri, document.positionAt(document.getText().length), ' + nota');
          if (await vscode.workspace.applyEdit(edit)) results.edits++;
        }
      });
      page(panel, true);
    },
  }));
  owned(vscode.window.registerCustomEditorProvider('forge.bytes', {
    async openCustomDocument(uri, _open, token) {
      const bytes = await vscode.workspace.fs.readFile(uri);
      if (token.isCancellationRequested) throw new Error('Cancelada');
      return { uri, bytes, dispose() { results.closed.push('bytes'); } };
    },
    resolveCustomEditor(document, panel) {
      results.opened.push(['readonly', document.bytes.byteLength]);
      panel.webview.onDidReceiveMessage(message => {
        if (message === 'ready') void panel.webview.postMessage(Array.from(document.bytes).join(' '));
        if (message?.seen) results.bytes.push(message.seen);
      });
      page(panel, false);
    },
  }));
  command('report', () => results);
  command('bytes', () => vscode.commands.executeCommand('vscode.openWith',
    vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, 'datos.muestra'), 'forge.bytes'));
  command('edit', () => current?.webview.postMessage({ edit: true }));
};
