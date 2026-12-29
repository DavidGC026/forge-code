const vscode = require('vscode');

exports.activate = context => {
  const { languages, SemanticTokensBuilder, SemanticTokensLegend, Range } = vscode;
  const legend = new SemanticTokensLegend(['function', 'variable', 'class', 'factory'], ['declaration']);
  const counters = { full: 0, partial: 0, range: 0 };
  const changed = new vscode.EventEmitter();
  let alternate = false;
  const build = (doc, area) => {
    const builder = new SemanticTokensBuilder(legend);
    for (const [line, word] of doc.getText().split(/\r?\n/).entries()) {
      const match = /^(crear|usar)\s+(\w+)/.exec(word);
      if (!match) continue;
      const range = new Range(line, match[0].length - match[2].length, line, match[0].length);
      if (area && !area.intersection(range)) continue;
      if (match[1] === 'crear') builder.push(range, alternate ? 'class' : 'factory', ['declaration']);
      else builder.push(range, 'variable');
    }
    return builder.build('versión interna ' + doc.version);
  };
  let before;
  context.subscriptions.push(
    changed,
    vscode.commands.registerCommand('forge.semantic.counts', () => ({ ...counters })),
    vscode.commands.registerCommand('forge.semantic.refresh', () => { alternate = !alternate; changed.fire(); }),
    languages.registerHoverProvider('mirador', {
      provideHover(doc) { return new vscode.Hover('Lenguaje activo · ' + doc.languageId); },
    }),
    languages.registerDocumentSemanticTokensProvider({ language: 'mirador', pattern: '**/*.mirador.txt' }, {
      onDidChangeSemanticTokens: changed.event,
      provideDocumentSemanticTokens(doc) {
        counters.full++;
        return before = build(doc);
      },
      provideDocumentSemanticTokensEdits(doc, previous) {
        counters.partial++;
        if (before?.resultId !== previous) return before = build(doc);
        const next = build(doc);
        const edit = new vscode.SemanticTokensEdit(0, before.data.length, next.data);
        before = next;
        return new vscode.SemanticTokensEdits([edit], next.resultId);
      },
    }, legend),
    languages.registerDocumentRangeSemanticTokensProvider({ language: 'mirador', pattern: '**/Miradorfile' }, {
      provideDocumentRangeSemanticTokens(doc, range) {
        counters.range++;
        return build(doc, range);
      },
    }, legend)
  );
};
