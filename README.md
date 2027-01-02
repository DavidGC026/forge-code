# Forge Code

Editor de código de escritorio (Electron + React + TypeScript + Monaco).
La UI y los prompts del agente van en español. El [chat integrado](./docs/ai-and-agents.md)
muestra las propuestas antes de crear o modificar archivos y protege las
ediciones pendientes.

Forge Code ya edita, busca, habla con Git y con varios LLMs, y abre workspaces
por SSH. El trabajo grande en curso es una plataforma de extensiones
compatible de forma incremental con VS Code: hoy corre el motor
declarativo y el Extension Host ya carga `main` y ejecuta
`activate`/`deactivate` en un proceso separado. La API de VS Code sigue
siendo parcial. Las extensiones ya pueden publicar texto en **Salida**,
solicitar datos, mostrar progreso y pedir acceso al portapapeles por operación.
En carpetas de confianza, `context.secrets` utiliza el llavero del sistema.
Los [proveedores de lenguaje](./docs/extensions-phase5-progress.md) aportan
diagnósticos, formato, sugerencias, ayuda al pasar el cursor y firmas.
Usa **F12** para ir a una definición, **Mayús+F12** para buscar referencias
y **Ctrl+Mayús+O** para elegir un símbolo del archivo. **F2** permite
renombrarlo y revisar la lista de archivos afectados si hay cambios fuera
del documento activo. El selector de color, los enlaces y las pistas dentro
del código también aceptan proveedores de extensiones. La **Edición vinculada**
se activa en Preferencias. Forge reconoce nombres, patrones y sufijos de
archivo declarados por los lenguajes. El resaltado semántico convive con
las gramáticas de TextMate.
Las extensiones pueden añadir [vistas en árbol](./docs/extensions-phase6-progress.md)
al Explorador y a otros paneles. Las flechas abren y recorren las ramas,
Espacio marca una casilla y Enter ejecuta la acción de la fila.
En el panel **Git**, los proveedores de control de versiones pueden añadir
grupos y comparar archivos. **Ctrl+Enter** envía el mensaje al proveedor activo.
En **Extensiones** puedes elegir el tema de color y, si están instalados,
los temas de iconos de archivos y de acciones por separado.
Las [terminales de extensiones](./docs/extensions-phase7-progress.md) se
identifican en el panel inferior y requieren una carpeta de confianza.
En **Ejecutar** puedes iniciar y detener tareas de las extensiones,
ver su salida en la terminal y consultar el historial de la sesión.
El contador de avisos abre **Problemas** para ir al archivo y la línea.
En el mismo panel, **Pruebas** permite elegir un perfil, ejecutar una suite
o un caso, revisar fallos con sus valores y abrir el código correspondiente.
Las extensiones pueden abrir [paneles web](./docs/extensions-phase8-progress.md)
en una carpeta local de confianza. La cabecera identifica al autor de la vista.
Forge pide confirmación antes de abrir un enlace externo o ejecutar un comando
desde ella. Los paneles recuperables reaparecen al volver al proyecto cuando
el llavero del sistema está disponible.

Con **Ctrl+\\** [divides el editor](./docs/workbench-design.md#editor-dividido)
para ver dos archivos a la vez, o dos partes del mismo. **Abrir al lado** en
el Explorador usa el otro lado, y **Ctrl+1** y **Ctrl+2** cambian entre ambos.

Usa **Abrir con…** en el Explorador para elegir un editor de extensión.
Las vistas de texto comparten los cambios pendientes y el guardado con
Monaco. También se admiten visores de archivos binarios de solo lectura.
Si instalas una extensión con un serializador de cuadernos, puedes agregar,
editar y mover celdas, consultar sus salidas y guardar con **Ctrl+S**.
Elige un controlador compatible y pulsa **Ctrl+Enter** para ejecutar una
celda de código. **Detener ejecución** cancela la solicitud.
**Ver con** abre una vista interactiva de la salida si hay una extensión
compatible.

La ficha de cada extensión indica [dónde se ejecuta](./docs/extensions-phase9-progress.md)
y explica la elección. Las extensiones que aportan un único paquete de
navegador pueden activar comandos, acceder a documentos y ofrecer ayuda
al editar desde un Web Worker aislado.

En proyectos locales de confianza, **Explorador → Carpetas virtuales → +**
permite elegir un proveedor de archivos instalado y abrir una dirección de
ese proveedor. El acceso empieza en solo lectura. Si autorizas escritura,
las extensiones compatibles también podrán modificar esa carpeta durante
la sesión. Si se desconecta el proveedor con cambios pendientes, usa
**Guardar copia local** para conservarlos en un archivo nuevo.

En una [carpeta SSH](./docs/remote-workspaces.md), **Extensiones → Confiar
durante esta sesión** permite elegir qué paquetes se ejecutan en el
servidor. Pulsa **Permitir por SSH** en la extensión y confirma la versión.
Requiere Node.js 18 o posterior en el servidor y acceso SSH sin interacción.
Con **Selección SSH** puedes guardar las versiones y preferencias de edición
para esa carpeta en tu perfil. Cada sesión requiere volver a confirmar la
ejecución. Puedes retirar el permiso de una extensión o la confianza en toda
la carpeta.

Con un depurador instalado, marca una línea con **F9**, elige una
configuración en **Ejecutar** e inicia con **F5**. En pausa puedes
avanzar con **F10**, consultar variables y usar la consola de depuración.
**Mayús+F5** detiene la sesión. El selector también incluye las
[configuraciones compuestas](./docs/extensions-phase7-progress.md) de
`.vscode/launch.json`, que inician varias sesiones a la vez.
En **Proveedores y agentes** puedes retirar permisos y cerrar sesiones de
los proveedores de autenticación registrados por extensiones.
En Preferencias puedes elegir el **Formateador** y activar **Formato al escribir**.
Se comprobaron [Prettier 10.4.0 y ESLint 2.4.4](./docs/extensions-public-corpus.md)
en Linux con formato, diagnósticos y correcciones desde **Ctrl+.**
También se probó la [activación de cinco extensiones juntas](./docs/extensions-public-corpus.md#activación-conjunta-en-un-perfil-anterior),
incluidos el arranque y la detención de Live Server.
La [verificación en Linux](./docs/extensions-phase4-progress.md) incluye un VSIX
con una lista de selección y validación de texto en el editor empaquetado. Consulta la
[matriz de compatibilidad](./docs/extensions-compatibility.md) antes de
instalar una extensión.

Abre **Archivo → Perfiles** para crear un perfil local o usa
`--profile "Trabajo"` al iniciar Forge. En **Extensiones**, usa
`@recommended` para ver las sugerencias del proyecto y `@updates` para
configurar las comprobaciones. Consulta la [guía de la tienda](./docs/extensions-marketplace.md).

Documentación: [docs/README.md](./docs/README.md). Identidad, rutas y
compatibilidad de datos: [brand-and-rename.md](./docs/brand-and-rename.md).

## Requisitos

- Node.js 22.13+ y [pnpm](https://pnpm.io) 11.11.0. El instalador de pnpm 11 requiere Node 22.13 o posterior.
- `git` en el PATH (Source Control)
- cliente OpenSSH (`ssh`) si vas a abrir un workspace remoto
- Los CLIs de los agentes de terminal (`codex`, `claude`, `cursor-agent`,
  `agy`) son opcionales: Forge Code los lanza si existen

La carpeta de trabajo y el repositorio se llaman `forge-code` (antes
`editor-app`). Código en [GitHub](https://github.com/DavidGC026/forge-code)
y copia privada en [Git dvguzman](https://git.dvguzman.com/DavidGC026/forge-code).
Tras clonar, entra en la carpeta y prepara el módulo nativo `node-pty`:

```bash
git clone git@github.com:DavidGC026/forge-code.git
cd forge-code
pnpm install --frozen-lockfile
pnpm rebuild:native
```

`pnpm install` también corre `electron-builder install-app-deps`. Si el
PTY no arranca, vuelve a ejecutar `rebuild:native`.

## Scripts

| Comando | Qué hace |
| --- | --- |
| `pnpm dev` | Vite en `:5173`, compila Electron y abre la ventana |
| `pnpm build` | Compila `dist-electron/` + `dist/` (renderer) |
| `pnpm test` | Pruebas de editor y extensiones |
| `pnpm typecheck` | TypeScript del editor y de Electron |
| `pnpm test:desktop` | Prueba de interfaz con el ejecutable empaquetado de Linux y un perfil temporal |
| `pnpm test:portable` | Contratos sin dependencia del escritorio para la matriz multiplataforma |
| `pnpm test:remote` | Contratos de integración SSH con transporte de prueba |
| `pnpm test:stress` | Entradas generadas y carga del proceso de extensiones |
| `pnpm test:report` | Actualiza la matriz a partir de las pruebas completas y del ejecutable actual |
| `pnpm test:extensions` | Suite `node:test` de `tests/extensions/` |
| `pnpm package` | AppImage Linux en `release/` |
| `pnpm rebuild:native` | Rebuild de `node-pty` contra la ABI de Electron |

El AppImage incluye Monaco y TypeScript. Se pueden abrir documentos y
consultar símbolos y aceptar sugerencias de [TypeScript y JavaScript](./docs/lsp.md)
con documentación e importaciones automáticas sin red.
Las pruebas del editor están en `tests/editor/` y las de extensiones en
`tests/extensions/`. Después de empaquetar, `pnpm test:desktop` verifica las
[tareas, pruebas y depuración](./docs/extensions-phase7-progress.md),
los [paneles web, editores y cuadernos](./docs/extensions-phase8-progress.md),
las [extensiones de navegador, las carpetas y los documentos virtuales](./docs/extensions-phase9-progress.md),
la [tienda y la recuperación en modo seguro](./docs/extensions-phase10-progress.md)
y la edición nativa con TypeScript en una sesión gráfica de Linux. Se puede usar `xvfb-run -a pnpm test:desktop`
cuando no haya una pantalla física.

Los informes JSON y Markdown se guardan en `reports/`. Después de ejecutar
`pnpm test`, `pnpm package` y `pnpm test:desktop`, usa `pnpm test:report`
para regenerar los [resultados publicados](./docs/extensions-test-results.md).
La [guía de verificación](./docs/extensions-security-and-testing.md) detalla
cómo comprobar otro binario o ejecutar la matriz de GitHub bajo demanda.

Repositorios, publicación y descargas: [repositories-and-releases.md](./docs/repositories-and-releases.md).

## Empaquetado

`pnpm package` corre `scripts/prepare-pack.mjs` y luego electron-builder
sobre `.electron-pack/`. El script sigue los enlaces de pnpm desde cada
paquete, anida las versiones en conflicto y comprueba el árbol preparado
antes de empaquetar. Si falta una dependencia de producción, el proceso
se detiene. El AppImage queda en `release/` con el nombre de producto
**Forge Code**. `node-pty` y `typescript` van fuera
del asar (`asarUnpack`). El paquete se llama `forge-code`; el identificador
instalable continúa siendo `com.forge.app` por compatibilidad.

Hoy el target de `package.json` es solo Linux. Windows y macOS no están
en el pipeline.

## Mapa rápido

| Pieza | Dónde |
| --- | --- |
| Proceso main | `electron/main.ts` y módulos vecinos |
| Puente IPC | `electron/preload.ts` → `window.electronAPI` |
| Renderer | `src/` (React 18 + Zustand + Tailwind) |
| Extensiones | `electron/extensions/`, `src/extensions/`, [docs del sistema](./docs/extensions-architecture.md) |
| Config global | `forge-config.json` en el perfil histórico de Electron (`forge` / `Forge`) |
| Por workspace | `.forge/` (`settings.json`, `history.json`, `PROJECT.md`) |

Arquitectura del editor: [docs/app-architecture.md](./docs/app-architecture.md).
