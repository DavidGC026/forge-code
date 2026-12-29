export const activityNames = {
  commands: 'Comandos', language: 'Lenguajes', trees: 'Árboles', controls: 'Controles',
  mounts: 'Archivos virtuales', webviews: 'Paneles', notebooks: 'Cuadernos', debug: 'Depuración',
  tests: 'Pruebas', tasks: 'Tareas', auth: 'Cuentas', uri: 'Enlaces', scm: 'Control de versiones',
  terminal: 'Terminal', virtual: 'Documentos virtuales', files: 'Eventos de archivos',
} as const;

export type ActivityArea = keyof typeof activityNames;
export type Activity = { area: ActivityArea; completed: number; failed: number };
export type PackageActivity = { id: string; version: string; areas: Activity[] };
export type Outcome = { id: string; generation: number; area: ActivityArea; completed: boolean };

export function activityArea(method: string, payload: unknown): ActivityArea | undefined {
  switch (method) {
    case 'commands.execute': return 'commands';
    case 'languages.provide':
    case 'languages.invoke': return 'language';
    case 'window.treeEvent': return 'trees';
    case 'window.uiEvent': return 'controls';
    case 'workspace.files.changed': return 'files';
    case 'features.event': {
      const name = (payload as { name?: unknown })?.name;
      if (typeof name === 'string' && Object.prototype.hasOwnProperty.call(activityNames, name)) return name as ActivityArea;
    }
  }
}

export const verdicts = {
  disabled: 'Deshabilitada',
  blocked: 'Ejecución bloqueada',
  stopped: 'Proceso detenido',
  declarative: 'Solo contribuciones declarativas',
  failed: 'Falló la activación',
  limited: 'Se observaron incidencias',
  waiting: 'Sin actividad comprobada',
  activated: 'Activada, sin operaciones medidas',
  responded: 'Respondió sin incidencias en las operaciones medidas',
} as const;

export function runtimeVerdict(input: {
  enabled: boolean; target?: string; stopped: boolean; active: boolean; failed: boolean;
  incidents: boolean; areas: readonly Activity[];
}): keyof typeof verdicts {
  if (!input.enabled) return 'disabled';
  if (input.target === 'blocked') return 'blocked';
  if (input.target === 'declarative') return 'declarative';
  if (input.stopped) return 'stopped';
  if (input.failed) return 'failed';
  if (input.incidents || input.areas.some(item => item.failed > 0)) return 'limited';
  if (input.areas.some(item => item.completed > 0)) return 'responded';
  return input.active ? 'activated' : 'waiting';
}
