import { useStore } from '../store';
import type { AIMessage, ChatRole } from '../types';

/** Convert an absolute path to a workspace-relative one when possible. */
function relativize(workspacePath: string | null, full: string): string {
  if (!workspacePath) return full;
  if (full === workspacePath) return '.';
  const ws = workspacePath.endsWith('/') || workspacePath.endsWith('\\') ? workspacePath : workspacePath + (workspacePath.includes('\\') && !workspacePath.includes('/') ? '\\' : '/');
  return full.startsWith(ws) ? full.slice(ws.length) : full;
}

/**
 * Build the messages array that's sent to the LLM provider, given the
 * current renderer-side conversation history.
 */
export function buildLLMMessages(
  systemPrompt: string,
  uiMessages: AIMessage[],
  pendingToolResults: { toolCallId?: string; resultText: string }[],
): ChatRole[] {
  const out: ChatRole[] = [{ role: 'system', content: systemPrompt }];

  for (const m of uiMessages) {
    if (m.role === 'user') {
      out.push({ role: 'user', content: m.content });
    } else if (m.role === 'assistant') {
      // The assistant's "content" stored in our UI is the visible narration
      // only; to make the model aware of its previous tool calls we
      // re-serialise them.
      let serialized = m.content;
      if (m.toolCalls && m.toolCalls.length > 0) {
        const toolBlocks = m.toolCalls
          .map(
            (tc) =>
              `<tool>${JSON.stringify({ name: tc.name, args: tc.args })}</tool>`,
          )
          .join('\n');
        serialized = (serialized ? serialized + '\n' : '') + toolBlocks;
      }
      if (serialized.length > 0) {
        out.push({ role: 'assistant', content: serialized });
      }
    }
  }

  if (pendingToolResults.length > 0) {
    const body = pendingToolResults
      .map(
        (r, i) =>
          `Resultado de la herramienta #${i + 1}:\n${r.resultText}`,
      )
      .join('\n\n');
    out.push({
      role: 'user',
      content: `[RESULTADOS DE HERRAMIENTAS]\n${body}\n\nContinúa con la tarea o responde al usuario si has terminado.`,
    });
  }

  return out;
}

/** Build the context body string that becomes the active context. */
export async function buildActiveContext(): Promise<{
  description: string;
  body: string;
  projectMd: string | null;
}> {
  const state = useStore.getState();
  const ws = state.workspacePath;
  if (!ws) {
    return { description: 'Sin proyecto abierto.', body: '', projectMd: null };
  }

  // PROJECT.md
  let projectMd: string | null = null;
  try {
    projectMd = await window.electronAPI.agent.readFileSafe(ws, 'PROJECT.md');
  } catch {
    projectMd = null;
  }

  const selectedPath = state.selectedPath;
  const selectedKind = state.selectedKind;

  // No selection → use the project root as context (folder snapshot).
  let description: string;
  let body: string;

  if (!selectedPath || !selectedKind) {
    description = `Raíz del proyecto: ${ws}`;
    const snapshot = await window.electronAPI.agent.snapshotFolder(ws, ws);
    body = snapshot
      .map((f) => `### ${f.relPath}\n${f.content}`)
      .join('\n\n');
  } else if (selectedKind === 'file') {
    description = `Archivo seleccionado: ${relativize(ws, selectedPath)}`;
    const content =
      (await window.electronAPI.agent.readFileSafe(ws, selectedPath)) ?? '';
    body = `### ${relativize(ws, selectedPath)}\n${content}`;
  } else {
    description = `Carpeta seleccionada: ${relativize(ws, selectedPath)}`;
    const snapshot = await window.electronAPI.agent.snapshotFolder(ws, selectedPath);
    body = snapshot
      .map((f) => `### ${f.relPath}\n${f.content}`)
      .join('\n\n');
  }

  return { description, body, projectMd };
}
