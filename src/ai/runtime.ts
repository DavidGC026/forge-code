/**
 * Agent runtime — owns the user-message → tool-execution → response loop.
 *
 * The runtime runs entirely in the renderer (it talks to the main process
 * via the `window.electronAPI.ai` and `.agent` namespaces). It is invoked
 * from the AI panel input area.
 */

import { cleanIpcError } from '../store/utils/ipcError';
import { useStore } from '../store';
import {
  AIToolCall,
  ProviderId,
} from '../types';
import {
  buildInitSystemPrompt,
  buildSystemPrompt,
  parseAssistantTurn,
} from './protocol';
import { finishRun, makeId, startRun, stopRun, streamSingleTurn } from './session';
import { executeTool, statusLabelFor } from './toolCalls';
import { reviewWrite } from './review';
import { AssistantStreamRouter } from './streamRouter';

import { buildLLMMessages, buildActiveContext } from './context';

const MAX_STEPS = 20;

// ─── Public entry: runUserPrompt ─────────────────────────────────────────

/**
 * Main entry point invoked when the user submits a message in the AI panel.
 * Handles commands (/init, /clear) and the agentic loop.
 */
export async function runUserPrompt(prompt: string): Promise<void> {
  const trimmed = prompt.trim();
  if (!trimmed || useStore.getState().aiStatus !== 'idle') return;

  const store = useStore.getState();
  const ws = store.workspacePath;
  const provider = store.aiActiveProvider;
  const model = store.aiActiveModel;

  if (!provider || !model) {
    pushSystemNotice('Configura primero una clave de API y selecciona un modelo.');
    return;
  }
  if (!ws) {
    pushSystemNotice('Abre primero una carpeta de proyecto.');
    return;
  }

  // ── Slash commands ──────────────────────────────────────────────────
  if (trimmed === '/clear') {
    store.clearAIConversation();
    return;
  }
  if (/^ssh:\/\//i.test(ws)) {
    pushSystemNotice('Las herramientas del chat requieren una carpeta local.');
    return;
  }
  if (trimmed !== '/init' && !store.aiInitDone) {
    pushSystemNotice(
      'Para usar el agente debes ejecutar primero el comando /init para generar PROJECT.md.',
    );
    return;
  }

  const signal = startRun();
  store.setAIStatus('initializing', 'Preparando contexto…');
  try {
    if (trimmed === '/init') return await runInit(signal);
    store.addAIMessage({ id: makeId('u'), role: 'user', content: trimmed });
    await runAgentLoop({ provider, model, workspacePath: ws, signal });
  } catch (error) {
    if (!signal.aborted) pushSystemNotice(error instanceof Error ? error.message : 'No se pudo completar la solicitud.');
  } finally {
    if (!signal.aborted) store.setAIStatus('idle');
    finishRun(signal);
  }
}

export function stopUserPrompt() {
  stopRun();
  const state = useStore.getState();
  state.aiPendingDiffResolver?.(false);
  state.setAIMessages(state.aiMessages.map(message => message.streaming || message.toolCalls?.some(tool => !tool.done)
    ? { ...message, streaming: false, liveWrites: undefined, error: 'Solicitud detenida.',
      toolCalls: message.toolCalls?.map(tool => tool.done ? tool : { ...tool, done: true, rejected: true }) }
    : message));
  state.setAIStatus('idle');
}

/** Pushes a synthetic system message into the chat. */
function pushSystemNotice(text: string): void {
  const { addAIMessage } = useStore.getState();
  addAIMessage({
    id: makeId('sys'),
    role: 'system',
    content: text,
  });
}

/** Run the multi-step agent loop until the model produces no tool calls
 *  (or we hit MAX_STEPS). */
async function runAgentLoop(opts: {
  provider: ProviderId;
  model: string;
  workspacePath: string;
  signal: AbortSignal;
}): Promise<void> {
  const { provider, model, workspacePath, signal } = opts;

  const ctx = await buildActiveContext();
  if (signal.aborted) return;
  const systemPrompt = buildSystemPrompt({
    workspacePath,
    projectMd: ctx.projectMd,
    contextDescription: ctx.description,
    contextBody: ctx.body,
  });

  let pendingResults: { resultText: string }[] = [];

  for (let step = 0; step < MAX_STEPS; step++) {
    // Build the messages array from the latest snapshot of the conversation.
    const snapshot = useStore.getState().aiMessages;
    const messages = buildLLMMessages(systemPrompt, snapshot, pendingResults);
    pendingResults = [];

    // Create assistant message placeholder
    const assistantId = makeId('a');
    useStore.getState().addAIMessage({
      id: assistantId,
      role: 'assistant',
      content: '',
      streaming: true,
    });
    useStore.getState().setAIStatus('streaming', 'Generando respuesta…');

    // Keep partial proposals in the chat only. Execution waits for complete
    // JSON and a separate decision for each destination.
    let preview = '';
    const router = new AssistantStreamRouter({
      onVisibleText: text => useStore.getState().appendToAIMessage(assistantId, text),
      onWriteStart: ruta => {
        preview = '';
        useStore.getState().agentLiveWriteUpdate(assistantId, ruta, { done: false, preview });
        useStore.getState().setAIStatus('streaming', 'Preparando ' + ruta + '…');
      },
      onWriteChunk: (ruta, chunk) => {
        preview = (preview + chunk).slice(-2400);
        useStore.getState().agentLiveWriteUpdate(assistantId, ruta, { preview });
      },
      onWriteEnd: ruta => useStore.getState().agentLiveWriteUpdate(assistantId, ruta, { done: true }),
    });

    // Always read the latest provider/model right before we send. This way,
    // if the user switches model between agent steps, the next request uses
    // the new selection without waiting for the loop to restart.
    const live = useStore.getState();
    const liveProvider = (live.aiActiveProvider || provider) as ProviderId;
    const liveModel = live.aiActiveModel || model;

    const { raw, error } = await streamSingleTurn({
      provider: liveProvider,
      model: liveModel,
      chatMessages: messages,
      signal,
      onDelta: (text) => router.push(text),
    });
    if (signal.aborted) return;
    router.finish();
    useStore.getState().updateAIMessage(assistantId, { liveWrites: undefined });

    if (error) {
      useStore.getState().updateAIMessage(assistantId, {
        streaming: false,
        error,
      });
      useStore.getState().setAIStatus('idle');
      return;
    }

    // Parse the assistant's raw text into visible narration + tool calls
    const parsed = parseAssistantTurn(raw);

    // Replace the streamed content with the cleaned visible text and attach
    // the tool calls so we can later re-serialise them when building the
    // next LLM messages array.
    useStore.getState().updateAIMessage(assistantId, {
      streaming: false,
      content: parsed.visibleText,
      toolCalls: parsed.toolCalls.map(
        (tc): AIToolCall => ({
          name: tc.name,
          args: tc.args,
          statusLabel: statusLabelFor(tc),
          done: false,
        }),
      ),
    });

    // No tool calls? We're done.
    if (parsed.toolCalls.length === 0) {
      useStore.getState().setAIStatus('idle');
      return;
    }

    // Execute tool calls sequentially so the diff modal works one-at-a-time.
    for (let i = 0; i < parsed.toolCalls.length; i++) {
      const tc = parsed.toolCalls[i];

      // Mark this tool call as "running" in the UI by updating the
      // corresponding entry in toolCalls[].
      const refreshTool = (patch: Partial<AIToolCall>) => {
        const msg = useStore.getState().aiMessages.find((m) => m.id === assistantId);
        if (!msg || !msg.toolCalls) return;
        const next = msg.toolCalls.map((t, idx) =>
          idx === i ? { ...t, ...patch } : t,
        );
        useStore.getState().updateAIMessage(assistantId, { toolCalls: next });
      };

      useStore.getState().setAIStatus('running_tool', statusLabelFor(tc));

      const exec = await executeTool(workspacePath, tc, signal);
      if (signal.aborted) return;
      refreshTool({
        done: true,
        paths: exec.paths,
        rejected: exec.rejected,
        error: exec.error,
      });
      pendingResults.push({ resultText: exec.result });
    }

    useStore.getState().setAIStatus('streaming', 'Procesando resultados…');
  }

  pushSystemNotice(`Se alcanzó el límite de ${MAX_STEPS} pasos.`);
  useStore.getState().setAIStatus('idle');
}

/** /init — generate PROJECT.md by asking the model to summarise the project. */
async function runInit(signal: AbortSignal): Promise<void> {
  const store = useStore.getState();
  const ws = store.workspacePath;
  const provider = store.aiActiveProvider;
  const model = store.aiActiveModel;
  if (!ws || !provider || !model) {
    pushSystemNotice('Falta workspace, proveedor o modelo.');
    return;
  }

  store.addAIMessage({
    id: makeId('u'),
    role: 'user',
    content: '/init',
  });
  const initMsgId = makeId('a');
  store.addAIMessage({
    id: initMsgId,
    role: 'assistant',
    content: '',
    streaming: true,
  });
  store.setAIStatus('initializing', 'Inspeccionando el proyecto y generando PROJECT.md…');

  // 1) Gather initial context for the model.
  let init: { tree: string; manifestFiles: { relPath: string; content: string }[] };
  try {
    init = await window.electronAPI.agent.initContext(ws);
    if (signal.aborted) return;
  } catch (err) {
    if (signal.aborted) return;
    store.updateAIMessage(initMsgId, {
      streaming: false,
      error: (err as Error).message,
    });
    store.setAIStatus('idle');
    return;
  }

  const systemPrompt = buildInitSystemPrompt({
    workspacePath: ws,
    tree: init.tree,
    manifestFiles: init.manifestFiles,
  });

  // 2) Stream the model.
  const { raw, error } = await streamSingleTurn({
    provider,
    model,
    chatMessages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: 'Genera ahora el archivo PROJECT.md usando la herramienta escribir_archivo.',
      },
    ],
    signal,
    onDelta: (text) => useStore.getState().appendToAIMessage(initMsgId, text),
  });

  if (signal.aborted) return;
  if (error) {
    store.updateAIMessage(initMsgId, { streaming: false, error });
    store.setAIStatus('idle');
    return;
  }

  const parsed = parseAssistantTurn(raw);
  const write = parsed.toolCalls.find(call => call.name === 'escribir_archivo');
  const tool: AIToolCall = {
    name: 'escribir_archivo', args: { ruta: 'PROJECT.md', contenido: write?.args.contenido },
    statusLabel: 'Preparando PROJECT.md…', done: false,
  };
  const update = (patch: Partial<AIToolCall>) => store.updateAIMessage(initMsgId, {
    streaming: false, content: parsed.visibleText, toolCalls: [{ ...tool, ...patch }],
  });
  if (!write || typeof write.args.contenido !== 'string' || !write.args.contenido.trim()) {
    store.updateAIMessage(initMsgId, { streaming: false, content: parsed.visibleText, error: 'Falta el contenido de PROJECT.md.' });
    return;
  }
  update({});
  try {
    const saved = await reviewWrite(ws, 'PROJECT.md', write.args.contenido, signal);
    if (signal.aborted) return;
    if (!saved) return update({ done: true, rejected: true });
    update({ done: true, paths: [saved.path] });
    const ready = await window.electronAPI.forge.ensureForgeDir(ws);
    if (signal.aborted) return;
    if (!ready) return pushSystemNotice('PROJECT.md se guardó. No se pudo iniciar el historial de este proyecto.');
    store.setAIInitDone(true);
    pushSystemNotice('PROJECT.md guardado. Ya puedes pedir cambios al agente.');
    await useStore.getState().saveProjectHistory();
  } catch (error) {
    if (!signal.aborted) update({ done: true, error: cleanIpcError((error as Error).message) });
  }
}
