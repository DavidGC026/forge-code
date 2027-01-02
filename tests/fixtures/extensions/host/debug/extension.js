const v = require('vscode');
const { adapter } = require('./adapter.cjs');

exports.activate = context => {
  const events = [];
  const type = 'forge-ensayo';
  const config = { type, name: 'Revisar lista', request: 'launch', program: '${workspaceFolder}/tareas.txt', stopOnEntry: true };
  context.subscriptions.push(
    v.debug.registerDebugConfigurationProvider(type, {
      provideDebugConfigurations() { return [config]; },
      resolveDebugConfiguration(folder, item) { events.push('resuelta'); return item; },
      resolveDebugConfigurationWithSubstitutedVariables(folder, item) {
        if (!item.program.startsWith(folder.uri.fsPath)) return;
        events.push('sustituida');
        return item;
      },
    }),
    v.debug.registerDebugAdapterDescriptorFactory(type, {
      createDebugAdapterDescriptor(session, executable) {
        if (session.configuration.external) return executable;
        const emitter = new v.EventEmitter();
        return new v.DebugAdapterInlineImplementation({
          onDidSendMessage: emitter.event, handleMessage: adapter(packet => emitter.fire(packet)),
          dispose() { emitter.dispose(); events.push('desechado'); },
        });
      },
    }),
    v.debug.registerDebugAdapterTrackerFactory('*', {
      createDebugAdapterTracker() {
        return {
          onWillStartSession() { events.push('observando'); },
          onWillReceiveMessage(packet) { events.push(packet.command); },
          onDidSendMessage(packet) { if (packet.type === 'event') events.push(packet.event); },
          onExit() { events.push('salida'); },
        };
      },
    }),
    v.debug.onDidChangeBreakpoints(change => events.push('puntos ' + change.added.length)),
    v.debug.onDidStartDebugSession(session => {
      events.push('sesión ' + session.name);
      v.debug.activeDebugConsole.appendLine('Preparado');
    }),
    v.debug.onDidReceiveDebugSessionCustomEvent(event => events.push('evento ' + event.event)),
    v.debug.onDidTerminateDebugSession(() => events.push('fin')),
    v.commands.registerCommand('fixture.debug.direct', () => v.debug.startDebugging(undefined, config)),
    v.commands.registerCommand('fixture.debug.child', name => v.debug.activeDebugSession.customRequest('spawnChild', {
      request: 'launch', configuration: { ...config, name, program: v.debug.activeDebugSession.configuration.program },
    })),
    v.commands.registerCommand('fixture.debug.end', () => v.debug.stopDebugging()),
    v.commands.registerCommand('fixture.debug.stats', async () => ({
      events, active: v.debug.activeDebugSession?.name ?? null,
      stops: (await v.debug.activeDebugSession?.customRequest('inspectStops'))?.stops,
    })),
  );
};
