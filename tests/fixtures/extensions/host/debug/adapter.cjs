'use strict';
const path = require('node:path');

/** Synthetic debugger with a late launch acknowledgement, a shared
 * variables reference, and three source lines. It never runs user code. */
function adapter(send) {
  let seq = 1, launch, file, line = 1, stops = [], spawning;
  const event = (event, body = {}) => send({ type: 'event', seq: seq++, event, body });
  const reply = (request, body = {}, success = true) =>
    send({ type: 'response', seq: seq++, command: request.command, request_seq: request.seq, success, body });
  const pause = reason => event('stopped', { threadId: 1, reason, allThreadsStopped: true });
  return packet => {
    if (packet.type === 'response' && packet.command === 'startDebugging')
      reply(spawning, { started: packet.success, message: packet.message });
    if (packet.type !== 'request') return;
    const args = packet.arguments || {};
    const answer = body => reply(packet, body);
    switch (packet.command) {
      case 'initialize':
        answer({ supportsConfigurationDoneRequest: true, supportsTerminateRequest: true,
          supportsFunctionBreakpoints: true, supportsRestartRequest: true });
        break;
      case 'launch': case 'attach':
        file = args.program;
        launch = packet;
        event('initialized');
        break;
      case 'setBreakpoints':
        if (args.source.path === file) stops = args.breakpoints.map(point => point.line);
        answer({ breakpoints: args.breakpoints.map(p => ({ id: p.line, verified: true, line: p.line })) });
        break;
      case 'setFunctionBreakpoints':
        answer({ breakpoints: args.breakpoints.map(() => ({ verified: true })) });
        break;
      case 'configurationDone':
        answer();
        reply(launch);
        event('thread', { reason: 'started', threadId: 1 });
        event('output', { category: 'stdout', output: 'Sesión de ensayo · café\n' });
        event('fixture.started', { ready: true });
        if (stops.length || launch.arguments.stopOnEntry) {
          line = stops[0] || 1;
          pause(stops.length ? 'breakpoint' : 'entry');
        }
        break;
      case 'threads': answer({ threads: [{ id: 1, name: 'Principal' }, { id: 2, name: 'Auxiliar' }] }); break;
      case 'stackTrace':
        answer({ stackFrames: [{ id: 10, name: args.threadId === 2 ? 'ayuda' : 'revisar', line, column: 1,
          source: { path: file, name: path.basename(file) } },
          { id: 11, name: 'inicio', line: 1, column: 2, source: { path: file } }] });
        break;
      case 'scopes': answer({ scopes: [{ name: 'Locales', variablesReference: args.frameId === 10 ? 1 : 3 }] }); break;
      case 'variables':
        answer({ variables: args.variablesReference === 1 ? [
          { name: 'línea', value: String(line), type: 'number', variablesReference: 0 },
          { name: 'tarea', value: 'Objeto', variablesReference: 2 },
        ] : [{ name: 'estado', value: args.variablesReference === 2 ? 'pendiente' : 'inicial', variablesReference: 0 }] });
        break;
      case 'evaluate': answer({ result: args.expression === 'línea' ? String(line) : 'desconocido' }); break;
      case 'next': case 'stepIn': case 'stepOut':
        line++;
        event('continued', { threadId: 1 });
        pause('step');
        answer();
        break;
      case 'continue': answer({ allThreadsContinued: true }); event('continued', { threadId: 1 }); break;
      case 'pause': answer(); pause('pause'); break;
      case 'restart': line = 1; answer(); pause('entry'); break;
      case 'inspectStops': answer({ stops }); break;
      case 'spawnChild':
        spawning = packet;
        send({ type: 'request', seq: seq++, command: 'startDebugging', arguments: args });
        break;
      case 'terminate': answer(); event('exited', { exitCode: 0 }); event('terminated'); break;
      case 'disconnect': answer(); break;
      default: reply(packet, {}, false);
    }
  };
}
module.exports = { adapter };

if (require.main === module) {
  const receive = adapter(message => {
    const body = Buffer.from(JSON.stringify(message));
    process.stdout.write('Content-Length: ' + body.length + '\r\n\r\n');
    process.stdout.write(body);
  });
  let data = Buffer.alloc(0);
  process.stdin.on('data', next => {
    data = Buffer.concat([data, next]);
    while (data.length) {
      const end = data.indexOf('\r\n\r\n');
      if (end < 0) return;
      const length = Number(data.subarray(0, end).toString().split(':')[1]);
      if (!Number.isSafeInteger(length) || length < 1 || length > 1000000) process.exit(1);
      if (data.length < end + 4 + length) return;
      receive(JSON.parse(data.subarray(end + 4, end + 4 + length).toString()));
      data = data.subarray(end + 4 + length);
    }
  });
}
