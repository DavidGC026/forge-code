const v = require('vscode');

exports.activate = context => {
  const c = v.tests.createTestController('taller', 'Taller');
  const file = v.Uri.joinPath(v.workspace.workspaceFolders[0].uri, 'tareas.txt');
  const suite = c.createTestItem('suite', 'Lista de tareas', file);
  suite.canResolveChildren = true;
  const first = c.createTestItem('first', 'Escribir pruebas', file);
  first.range = new v.Range(0, 0, 0, 4);
  const second = c.createTestItem('second', 'Publicar', file);
  second.range = new v.Range(2, 0, 2, 4);
  const tag = new v.TestTag('lenta');
  second.tags = [tag];
  const stats = { resolved: 0, refreshed: 0, runs: [], stopped: 0 };
  c.resolveHandler = item => {
    stats.resolved++;
    if (!item) c.items.add(suite);
    else if (item === suite) suite.children.replace([first, second]);
  };
  c.refreshHandler = () => { stats.refreshed++; c.invalidateTestResults(); };
  function run(request) {
    const exec = c.createTestRun(request, 'Revisión');
    const all = !request.include || request.include.includes(suite);
    if (all) suite.children.replace([first, second]);
    const items = all ? [first, second] : request.include;
    stats.runs.push(items.map(t => t.id));
    for (const test of items) {
      exec.enqueued(test);
      exec.started(test);
      if (test === first) exec.passed(test, 14);
      else {
        const failure = v.TestMessage.diff('Queda una tarea pendiente', 'Listo', 'TODO');
        failure.location = new v.Location(file, test.range);
        exec.failed(test, [failure], 26);
      }
    }
    exec.appendOutput('Casos de ensayo revisados\r\n');
    exec.end();
  }
  c.createRunProfile('Comprobar', v.TestRunProfileKind.Run, (request, token) => {
    run(request);
    if (request.continuous) {
      const observer = v.workspace.onDidChangeTextDocument(event => {
        if (event.document.uri.toString() === file.toString()) run(request);
      });
      token.onCancellationRequested(() => { observer.dispose(); stats.stopped++; });
    }
  }, true, undefined, true);
  c.createRunProfile('Mantener en curso', v.TestRunProfileKind.Run, async (request, token) => {
    const exec = c.createTestRun(request);
    exec.started(second);
    exec.token.onCancellationRequested(() => stats.stopped++);
    await new Promise(resolve => token.onCancellationRequested(resolve));
    exec.end();
  }, false, tag);
  const details = new WeakMap();
  const coverage = c.createRunProfile('Medir cobertura', v.TestRunProfileKind.Coverage, request => {
    const exec = c.createTestRun(request, 'Cobertura de ensayo');
    suite.children.replace([first, second]);
    exec.passed(first);
    const points = [
      new v.StatementCoverage(5, new v.Range(0, 0, 0, 4)),
      new v.StatementCoverage(2, new v.Position(1, 0), [
        new v.BranchCoverage(2, undefined, 'Sí'),
        new v.BranchCoverage(false, undefined, 'No'),
      ]),
      new v.StatementCoverage(false, new v.Range(2, 0, 2, 4)),
      new v.DeclarationCoverage('preparar', true, new v.Position(0, 0)),
    ];
    const report = v.FileCoverage.fromDetails(file, points);
    details.set(report, { run: exec, points });
    exec.onDidDispose(() => { stats.disposed = (stats.disposed || 0) + 1; });
    exec.addCoverage(report);
    exec.end();
  });
  coverage.loadDetailedCoverage = (run, report, token) => {
    const source = details.get(report);
    if (!source || source.run !== run || token.isCancellationRequested) throw new Error('Cobertura caducada.');
    stats.loaded = (stats.loaded || 0) + 1;
    return source.points;
  };
  context.subscriptions.push(c,
    v.commands.registerCommand('fixture.tests.direct', () => { run(new v.TestRunRequest([first])); return true; }),
    v.commands.registerCommand('fixture.tests.stats', () => stats),
  );
};
