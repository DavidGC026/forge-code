# Arquitectura del editor Forge Code

Estado: **mapa del producto**, no de la plataforma de extensiones.
Extensiones: [extensions-architecture.md](./extensions-architecture.md).

## Tres procesos

```
┌─────────────────────┐   IPC tipado    ┌──────────────────────┐
│  Renderer (React)   │ ◄────────────► │  Preload            │
│  src/               │  contextBridge  │  electron/preload.ts │
└─────────────────────┘                 └──────────┬───────────┘
                                                   │ ipcMain
                                        ┌──────────▼───────────┐
                                        │  Main (Node)         │
                                        │  electron/main.ts    │
                                        └──────────┬───────────┘
                                                   │
                    ┌──────────────┬───────────────┼────────────┐
                    ▼              ▼               ▼            ▼
              PTY / SSH      git CLI        LLM HTTP      utilityProcess
              node-pty       OpenSSH        ai-providers  Extension Host
```

Reglas que ya se cumplen y no hay que romper:

- El renderer no habla con red, disco privilegiado ni con el Extension
  Host. Todo pasa por `window.electronAPI`.
- Main es el broker. El host de extensiones corre en un `utilityProcess`
  y el renderer solo observa estado.
- En el renderer de Electron no se usa `window.prompt()` /
  `window.alert()`. Ver [remote-ssh-modal.md](./remote-ssh-modal.md).

## Dónde vive cada dominio

| Dominio | Main | Renderer | Doc |
| --- | --- | --- | --- |
| FS, watcher, ventanas, Live Server | `electron/main.ts`, `electron/workspaces/watchers.ts` | `store/slices/`, Explorer, StatusBar | este archivo |
| Workspace remoto | `main.ts` (`ssh://`) | `remoteSlice.ts` | [remote-workspaces.md](./remote-workspaces.md) |
| Terminal / PTY | `main.ts` | `terminalSlice.ts`, `TerminalSessionManager` | [terminal-session-persistence.md](./terminal-session-persistence.md) |
| Git + GitHub | `git.ts`, `github-auth.ts` | `gitSlice.ts`, SourceControl | [git-and-scm.md](./git-and-scm.md) |
| IA nativa y tools | `ai-providers.ts`, `agent-tools.ts` | `src/ai/`, AIPanel | [ai-and-agents.md](./ai-and-agents.md) |
| Claude Code IDE | `claude-ide.ts` | `App.tsx` | [ai-and-agents.md](./ai-and-agents.md) |
| LSP (TS/JS nativo) | `lsp-manager.ts` | `src/lsp/client.ts` | [lsp.md](./lsp.md) |
| Controles de extensiones | `WorkbenchUi`, `WorkbenchUiBridge` | `extensions/uiStore.ts`, `components/Extensions/` | [interacción](./extensions-phase4-progress.md) |
| Extensiones | `electron/extensions/` | `src/extensions/`, `extensionSlice.ts` | [extensions-architecture.md](./extensions-architecture.md) |

`electron/extensions.ts` es facade temporal del subsistema de
extensiones, no el composition root de Forge Code.

## Estado global

Zustand combina los módulos en `src/store/index.ts`. Los contratos viven en `src/store/contract.ts`.

- `groupsSlice` — uno o dos grupos de pestañas sobre `openTabs`; `withGroups.ts` los mantiene al día
- `layoutSlice` — visibilidad, anchos, dock de agentes, `localStorage`
  (`forge.layout.v1`)
- `terminalSlice` — sesiones PTY y agentes de terminal
- `gitSlice` — SCM
- `remoteSlice` — modal y conexión SSH
- `extensionSlice` — inventario, tienda, trust, host

- `workspaceSlice` y `filesSlice` gestionan el proyecto, el árbol y los archivos.
- `editorSlice`, `editorSettingsSlice` y `saveSlice` gestionan pestañas, ajustes y escrituras.
- `aiSlice` mantiene proveedores, conversación y escrituras en directo.
- `liveServerSlice` controla la vista previa local.

## Superficie IPC

`electron/contracts/desktop-api.ts` define la API del renderer y
`extension-api.ts` agrupa el contrato de extensiones. TypeScript comprueba
que `electron/preload.ts` proporciona los métodos y eventos declarados.

| Namespace | Para qué |
| --- | --- |
| (raíz) | diálogo abrir carpeta, FS, watcher, ventana, clipboard, shell |
| `remote` | `connect` / `browse` de workspaces `ssh://` |
| `terminal*` | crear, escribir, resize, matar, eventos PTY |
| `github` | device flow OAuth |
| `claudeIde` | bridge MCP ↔ renderer |
| `liveServer` | preview HTTP en `:5500` |
| `lsp` | start/stop + JSON-RPC al language server |
| `ai` | providers, keys, streaming |
| `agent` | tools de filesystem del agente (y del Search panel) |
| `git` | status, stage, commit, push/pull, diff, ramas |
| `forge` | historial de chat en `.forge/` |
| `profiles` | crear y abrir perfiles aislados |
| `ext` | catálogo, configuración, confianza, hosts, contribuciones y salud |

El preload valida la estructura de los diagnósticos de TypeScript, los eventos
del chat y las peticiones del IDE antes de invocar al renderer. Las respuestas
JSON-RPC genéricas entran como `unknown`. Los tipos compartidos de `workbench.ts`
incluyen los mensajes de IA, Git, archivos y la selección del editor.

Los observadores del árbol y los servidores de TypeScript pertenecen al
`webContents` de su ventana. Cada raíz local tiene su propio intervalo de
agrupación de eventos. El observador se cancela al cambiar de carpeta o
destruir su ventana. Las rutas SSH no se pasan a Chokidar.

`electron/extensions/composition/windows.ts` mantiene un entorno de
extensiones por ventana. Cada entorno tiene su propio proceso de Node cuando
lo necesita, su espejo de documentos, sus terminales y sus permisos SSH.
Los canales de interacción se registran en `webContents.ipc`. El perfil
comparte el catálogo, las versiones instaladas, el modo seguro y las
decisiones de confianza locales. Un cambio en la carpeta superior también
invalida la confianza heredada en las otras ventanas.

## Workbench

- **Activity Bar:** Explorer, Search, Git, Run, Agents, Extensions,
  Settings.
- **Explorer:** árbol, DnD, menús (incl. `explorer/context` de
  extensiones), Outline (símbolos LSP) y Timeline (log de Git por
  archivo).
- **Search:** find/replace de proyecto. Reutiliza `agent-tools`, no un
  motor aparte.
- **Ejecutar** reúne comandos del usuario (`localStorage`
  `forge.runCommands.v1`), scripts de `package.json`, tareas y pruebas
  de extensiones. La [depuración DAP](./extensions-phase7-progress.md)
  integra puntos de interrupción, variables y consola.
- **Command palette / Quick Open:** `commandRegistry.ts` + fuzzy. Atajos
  nativos habituales (`Ctrl+P`, `Ctrl+S`, `Ctrl+B`, `` Ctrl+` ``, etc.).
- **Live Server:** HTTP estático desde el workspace, puerto base 5500.
  Toggle en la status bar y acciones por archivo HTML.
- **Settings:** fuente, wrap, tab size, autosave, formato al guardar,
  modo de diff, resumen del proveedor IA, dock de agentes. Los settings
  de una extensión viven en su vista de detalle.

Persistencia de layout: `localStorage`. Persistencia de producto:
`forge-config.json` en `userData`, con escritura atómica por perfil.
Se retiró la dependencia de `electron-store`.

`electron/app-identity.ts` se carga primero en main y conserva los perfiles
históricos `forge` / `Forge`, incluido el almacenamiento de Chromium.
Ver [brand-and-rename.md](./brand-and-rename.md).

El último workspace se restaura con `workspace:restore`. Preload escucha
desde su inicio y conserva el evento hasta que React se suscribe; la entrega
se difiere a una microtarea para que el montaje de StrictMode no duplique la
apertura ni consuma el evento con una suscripción que ya se desmontó.

## Metadatos por workspace (`.forge/`)

| Archivo | Dueño |
| --- | --- |
| `settings.json` | scope workspace del `ConfigurationService` de extensiones |
| `history.json` | historial del chat del agente nativo |
| `PROJECT.md` | resumen que genera `/init` para el agente |

En workspaces remotos el scope workspace de extensiones está
desactivado. El agente nativo tampoco corre tools contra `ssh://`.

## Convenciones

- UI y prompts del agente: español.
- Estilos: Tailwind. Límites de tamaño y anti-monolitos:
  [CODING_GUIDELINES.md](./CODING_GUIDELINES.md).
- Un cambio de producto grande actualiza un doc de esta carpeta y el
  índice.

## Guardado y cierre de documentos

Cada archivo mantiene su último texto guardado. El autoguardado espera un
segundo por pestaña. Las escrituras de esa pestaña se serializan y una
respuesta tardía conserva como pendiente cualquier edición más reciente.
**Archivo → Guardar todo** incluye las pestañas ancladas.

Antes de cerrar pestañas, cerrar o cambiar de carpeta y salir de la ventana,
Forge ofrece guardar, descartar o cancelar. Un error deja el editor abierto.
El guardado manual permite resolver conflictos de disco de forma explícita.
El automático nunca autoriza una sobrescritura en conflicto.

En local, los archivos normales del usuario se escriben en un temporal
junto al original y se reemplazan tras comparar el contenido. Se preservan
los permisos Unix de acceso y los enlaces simbólicos. Los archivos con
enlaces duros o de otro propietario se escriben en su lugar. El reemplazo
no copia atributos extendidos ni ACL especiales. En SSH se compara con
`cmp` tras recibir los datos por stdin. Se requieren `mktemp`, `base64`
y un shell POSIX. La escritura remota final es en el archivo original.
Ninguna de estas operaciones toma un bloqueo exclusivo frente a otros
procesos. Las pruebas en `tests/editor/` cubren la comparación local y
el comando remoto sobre un directorio temporal.
