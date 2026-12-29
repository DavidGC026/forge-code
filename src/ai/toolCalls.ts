import type { ParsedToolCall } from './protocol';
import { cleanIpcError } from '../store/utils/ipcError';
import { reviewWrite } from './review';

/** Translate a parsed tool call into the user-facing status label. */
export function statusLabelFor(toolCall: ParsedToolCall): string {
  switch (toolCall.name) {
    case 'leer_archivo':
      return `Leyendo archivo ${toolCall.args.ruta || ''}…`;
    case 'escribir_archivo':
      return `Editando archivo ${toolCall.args.ruta || ''}…`;
    case 'listar_carpeta':
      return `Listando carpeta ${toolCall.args.ruta || '.'}…`;
    case 'buscar_en_proyecto':
      return `Buscando "${toolCall.args.texto || ''}" en el proyecto…`;
    default:
      return `Ejecutando ${toolCall.name}…`;
  }
}

/** Execute a single tool call. Returns a stringified result + UI metadata. */
export async function executeTool(
  workspacePath: string,
  toolCall: ParsedToolCall,
  signal: AbortSignal,
): Promise<{ result: string; paths?: string[]; rejected?: boolean; error?: string }> {
  const api = window.electronAPI.agent;

  try {
    switch (toolCall.name) {
      case 'leer_archivo': {
        const ruta = String(toolCall.args.ruta || '');
        if (!ruta) throw new Error('Falta argumento "ruta".');
        const r = await api.leerArchivo(workspacePath, ruta);
        return {
          result: `Contenido de ${ruta} (${r.bytes} bytes):\n${r.content}`,
          paths: [r.path],
        };
      }

      case 'escribir_archivo': {
        const { ruta, contenido } = toolCall.args;
        const r = await reviewWrite(workspacePath, ruta, contenido, signal);
        if (!r) {
          return { result: 'El usuario rechazó la propuesta. Conserva el archivo actual.', paths: [], rejected: true };
        }
        return {
          result: r.existed
            ? `Archivo ${ruta} actualizado (${r.bytes} bytes).`
            : `Archivo ${ruta} creado (${r.bytes} bytes).`,
          paths: [r.path],
        };
      }

      case 'listar_carpeta': {
        const ruta = String(toolCall.args.ruta || '.');
        const r = await api.listarCarpeta(workspacePath, ruta);
        const lines = r.entries.map(
          (e) => `${e.type === 'directory' ? '[D]' : '   '} ${e.name}`,
        );
        return {
          result: `Contenido de ${ruta}:\n${lines.join('\n')}`,
        };
      }

      case 'buscar_en_proyecto': {
        const texto = String(toolCall.args.texto || '');
        if (!texto) throw new Error('Falta argumento "texto".');
        const r = await api.buscarEnProyecto(workspacePath, texto);
        const lines = r.matches.map(
          (m) => `${m.path}:${m.line}  ${m.preview}`,
        );
        const suffix = r.truncated ? '\n(resultados truncados, hay más coincidencias)' : '';
        return {
          result:
            r.matches.length === 0
              ? `Sin coincidencias para "${texto}".`
              : `Resultados para "${texto}":\n${lines.join('\n')}${suffix}`,
        };
      }

      default:
        return {
          result: `Herramienta desconocida: ${toolCall.name}. Las disponibles son: leer_archivo, escribir_archivo, listar_carpeta, buscar_en_proyecto.`,
          error: 'unknown_tool',
        };
    }
  } catch (err) {
    const message = cleanIpcError((err as Error).message || String(err));
    return { result: `ERROR ejecutando ${toolCall.name}: ${message}`, error: message };
  }
}
