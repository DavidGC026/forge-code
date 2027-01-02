# Contrato y matriz de compatibilidad de extensiones

Esta matriz es la fuente de verdad del estado funcional. “Instalada” no
significa “compatible”. Un capability sólo avanza de nivel cuando cumple la
Definition of Done de la arquitectura.

## Niveles

| Nivel | Significado |
| --- | --- |
| `unsupported` | Forge reconoce la necesidad, pero no ofrece implementación |
| `metadata` | El manifiesto se conserva y se muestra; no se activa |
| `declarative` | La contribución se interpreta sin ejecutar código |
| `partial` | Existe una parte útil de la API, con limitaciones conocidas |
| `compatible` | Casos representativos y suite contractual pasan |
| `degraded` | Normalmente compatible, pero limitada por host/workspace/plataforma |
| `blocked` | Política, seguridad, engine, API proposed o dependencia impiden activar |

La UI debe mostrar nivel, razones y evidencia; nunca reducirlo a un badge
genérico “Active”.

## Estado real al 2026-12-29

Actualizada durante el [Milestone 10](./extensions-phase10-progress.md).
El motor declarativo cerró en el Milestone 2. Los
[resultados por área](./extensions-test-results.md) se generan desde
las pruebas y una sesión de escritorio. Esta tabla describe el alcance
de cada función, con los límites conocidos.

| Área | Estado | Observaciones |
| --- | --- | --- |
| Esquemas JSON | `declarative` | [Validación con Monaco](./extensions-phase5-progress.md) mediante `jsonValidation`, recursos del VSIX, referencias locales y copias incluidas para Prettier y ESLint. Sin descarga de esquemas |
| Perfiles | `partial` | Apertura desde la interfaz y CLI. Paquetes y ajustes de usuario por perfil. Procesos, documentos y permisos SSH por ventana. Selección por carpeta SSH de permisos temporales y preferencias de edición. Sin importación, sincronización de perfiles completos ni eliminación |
| Recomendaciones | `partial` | `@recommended`, listas de la carpeta local de confianza, exclusiones, configuración de ESLint y Prettier y ocultación por perfil. Sin espacios multirraíz ni SSH |
| Open VSX search/detail | `partial` | [Búsqueda paginada y ficha por versión](./extensions-phase10-progress.md). Filtros locales, plataforma, API de destino y documentación. Se acota el historial consultado y el README |
| Instalación Open VSX | `compatible` | Control de versión, identidad y procedencia. Verificación de SHA-256 y firma del archivo cuando se publican. Dependencias declaradas en el registro y el VSIX antes de activar. Paquetes opcionales por separado |
| VSIX local | `partial` | [Validación de ZIP](./extensions-phase10-progress.md), rutas y cuotas antes de extraer. SHA-256 local. Sin origen de catálogo ni instalación automática de dependencias |
| Uninstall | `partial` | Retira la extensión del registro, reinicia los procesos afectados y limpia archivos huérfanos si el inventario se puede verificar |
| Update/rollback | `compatible` | [Comprobación manual, aviso y descarga firmada para reinicio](./extensions-marketplace.md). Canales por paquete, pausa global o individual y reversión incluso tras reinstalar |
| Registry local | `compatible` | Puerto/adaptador tipado, escritura atómica y decoder tolerante con legacy |
| IPC de tienda | `partial` | Preload tipado, handshake list v1, `ext:config:*` y `ext:host:*`; el envelope RPC es del host, no de la tienda |
| Textos de manifiesto | `partial` | [Traducciones en español y textos originales](./extensions-phase10-progress.md) para nombres, comandos, ajustes y etiquetas. Se conserva la identidad de los temas |
| Color themes | `partial` | Conversión aproximada TextMate → tokens Monaco; Monaco no permite retirar un tema |
| Snippets | `declarative` | Providers por extensión con ownership y cleanup |
| Languages | `declarative` | Lenguajes por nombre, patrón y extensión del archivo. Reactivación con pestañas abiertas y gramáticas TextMate. La detección por primera línea depende de Monaco |
| Autenticación | `partial` | Proveedores activados al solicitar una cuenta. Selección nativa, consentimiento temporal con permisos exactos, eventos y cierre de sesión. Sin proveedores de cuenta integrados |
| Enlaces de extensión | `partial` | `onUri`, `window.registerUriHandler` y `env.asExternalUri/openExternal` para Forge y HTTPS con autorización. Sin túneles |
| Control de versiones | `partial` | `scm.createSourceControl`, mensajes, grupos y menús por proveedor. Comparación de dos archivos autorizados con `quickDiffProvider`. Las acciones de estado se muestran en el panel Git |
| Iconos de acciones | `partial` | `icons` y `productIconThemes` con fuentes locales, alias, selector y retirada. Árboles, menús y barra de estado |
| Iconos de archivos | `declarative` | Explorador, raíz de la carpeta y pestañas. Imágenes y fuentes locales, asociaciones por ruta, variantes claras y alto contraste |
| Recursos declarativos | `partial` | Readers aislados, path traversal y symlinks bloqueados en extract; falta validación de corpus público |
| Analyzer | `partial` | Análisis de contribuciones y, por separado, veredicto de sesión por extensión con respuestas, fallos, esperas y API faltantes. Una respuesta vacía no demuestra corrección |
| Grammars | `declarative` | TextMate real (vscode-textmate + oniguruma WASM) con estado multi-línea e inyecciones |
| Configuration | `partial` | Valores de fábrica, ajustes del usuario y de la carpeta, `inspect` y `onDidChangeConfiguration`. Una extensión puede escribir sus propios ajustes declarados en carpetas de confianza. Para `language-overridable` admite bloques por lenguaje, selectores combinados, valores por perfil y carpeta, inspección y eventos por documento |
| Commands | `partial` | `registerCommand`/`executeCommand`/`getCommands` ejecutan en el host desde la paleta, el menú del editor y keybindings; incluye `setContext` y `vscode.openWith` con restricciones. En carpetas de confianza admite 16 acciones concretas del editor y del grupo en la misma ventana, sin transportar argumentos |
| Keybindings | `declarative` | Atajos de una o dos pulsaciones por plataforma, con `when`, cancelación y reglas nativas en Monaco |
| Menús | `partial` | `explorer/context`, `editor/context`, `editor/title`, `view/title` y `view/item/context` con condiciones, grupos, iconos y hasta cinco niveles de submenús de la misma extensión |
| Context keys / `when` | `partial` | `setContext` con propiedad por extensión, comparaciones, `in` y `not in`. Sin expresiones regulares |
| Extension `main` | `partial` | CommonJS y [grafos de módulos ES](./extensions-phase10-progress.md) en Node local. Dependencias internas, importaciones dinámicas, reexportaciones, espera de nivel superior y API por propietario. Límites de tamaño y resolución |
| Inventario en ejecución | `partial` | `extensions.getExtension`, `all`, `onDidChange` y `context.extension` por proceso. Identidad, manifiesto, activación y exportaciones. Se detectan ciclos de activación y las consultas opcionales devuelven `undefined` |
| Fallo de un proceso aislado | `compatible` | Retira sus comandos, proveedores y vistas. Los demás procesos siguen disponibles. Los cuadernos abiertos conservan las celdas confirmadas en memoria hasta reiniciar las extensiones |
| Extensión `browser` | `partial` | [Web Worker](./extensions-phase9-progress.md) por extensión para un bundle CommonJS. Comandos, documentos, proveedores, archivos por RPC y estado persistente. Sin Node, red directa ni módulos adicionales |
| Activation events | `partial` | `*`, `onStartupFinished`, `onWorkspaceSymbol`, `onCommand`, `onLanguage`, `onView`, `onUri`, `onAuthenticationRequest`, `onFileSystem` y `workspaceContains`. Las vistas, los comandos y los lenguajes contribuidos por extensiones con `main` permiten activación implícita. Forge reevalúa el arranque después de cambiar la instalación o la carpeta |
| Pestañas | `partial` | `window.tabGroups` refleja texto, diffs, webviews, editores personalizados y notebooks en uno o dos grupos. Cierre programático solo para texto limpio, vigente y sin fijar en carpetas de confianza |
| Text editors | `partial` | `activeTextEditor`, `visibleTextEditors`, selección (multi-cursor incluido) y sus eventos, `showTextDocument` con `preserveFocus` y `viewColumn` y `editor.edit()`. Un archivo visible en los dos grupos es un solo `TextEditor` |
| Ediciones | `partial` | `WorkspaceEdit`/`TextEdit`/`applyEdit` con validación previa del conjunto. Los cambios en el editor activo se pueden deshacer y los archivos cerrados se guardan en disco. Un error de escritura puede dejar cambios parciales. Las operaciones de archivo del `WorkspaceEdit` (create/delete/rename) remiten a `workspace.fs` |
| Colecciones de diagnósticos | `partial` | `DiagnosticCollection`, `getDiagnostics` y cambios de colección. Marcas en Monaco y Problemas junto al LSP nativo, con validación de versión y limpieza al deshabilitar |
| Formato | `partial` | Documento, selección y caracteres disparadores. **Formato al escribir** es opcional. Las respuestas caducan al cambiar la revisión |
| Sugerencias y ayuda | `partial` | Completado con snippets, hover y firmas. Selectores por lenguaje, esquema y patrón. Resolución diferida de documentación y ediciones, sin comandos incrustados |
| Antes de guardar | `partial` | `onWillSaveTextDocument`, `waitUntil` y `TextDocumentSaveReason`. Las ediciones solo se aplican a la misma revisión del documento en carpetas de confianza |
| Text documents | `partial` | `workspace.textDocuments`, `openTextDocument`, eventos con un cambio UTF-16 por revisión, `TextDocument.save` y `workspace.saveAll`. Para guardar, el documento debe estar abierto en la carpeta de confianza y coincidir con el buffer de Forge |
| Sistemas de archivos de extensiones | `partial` | [Carpetas de sesión](./extensions-phase9-progress.md) con lector y escritor por proveedor, búsqueda, observación y permisos por raíz en proyectos locales de confianza |
| Documentos virtuales | `partial` | [Proveedores de texto](./extensions-phase9-progress.md) de Node local y navegador, esquemas propios, apertura, cambios, cancelación y pestañas de solo lectura en proyectos de confianza |
| `workspace.fs` | `partial` | `stat`/`read`/`write`/`readDirectory`/`createDirectory`/`delete`/`rename`/`copy` con `FileSystemError` tipado, local y SSH por la misma abstracción; restringido a workspace, directorio de la extensión (lectura) y storage — más estricto que VS Code, a propósito |
| Operaciones del Explorador | `partial` | Eventos de creación, renombrado y borrado dentro de una carpeta local de confianza. En Node local, `waitUntil` admite ediciones antes de la operación durante un plazo acotado |
| File watchers / `findFiles` | `partial` | `RelativePattern`, create/change/delete, ignore flags, cancelación de búsquedas y cleanup por owner/generación. Polling serializado local/SSH, sin seguir symlinks; límites 64 watchers, 20000 entradas/64 niveles. `files.exclude` sólo booleanos; no eventos breves entre polls ni aborto del SSH en vuelo. Detalle en [progreso 4.4](./extensions-phase4-progress.md) |
| Salida, selección y entrada | `partial` | Canales normales y de registro en Salida, selección simple y múltiple, separadores, `validateInput` y cancelación. Listas de hasta 2500 opciones y canales de 128 Ki caracteres. [Formularios persistentes](./extensions-phase4-progress.md#controles-de-entrada-persistentes) con `createQuickPick` y `createInputBox`, botones, pasos y selección. Los iconos externos usan un icono de sustitución |
| Progreso y portapapeles | `partial` | `window.withProgress` muestra una notificación cancelable independientemente de la ubicación pedida. `env.clipboard` lee o escribe texto con confianza y permiso explícito por operación |
| Almacenamiento | `partial` | `globalState` y `workspaceState` locales. `context.secrets` cifra con el llavero del sistema en carpetas de confianza y comunica cambios locales. Verificado en GNOME. Sin sincronización entre máquinas |
| VS Code API | `partial` | Facade por extensión con primitivas (`Disposable`, `EventEmitter`, `Uri`, cancelación), enums, `commands`, `window.show*Message`, `workspace.getConfiguration`, `workspace.isTrusted` y `ExtensionContext`; el resto lanza `UnsupportedApiError` y se reporta para el análisis de compatibilidad |
| Acciones y CodeLens | `partial` | Acciones rápidas con resolución diferida, ediciones, comandos y validación por revisión. CodeLens admite resolución y actualización por evento |
| Navegación | `partial` | Definiciones, declaraciones, implementaciones, tipos y referencias con autorización del destino. Símbolos de documento y proyecto, resolución diferida, jerarquías de llamadas y tipos, resaltado, plegado y selección. Destinos limitados a archivos autorizados y SSH |
| Pegado | `partial` | Proveedores de texto plano, metadatos locales y resolución bajo demanda. Solo Node local de confianza. Cambios adicionales limitados al documento activo |
| Renombrar símbolo | `partial` | `prepareRename` y `provideRenameEdits` desde F2, paleta y menú. Revisión entre archivos y un paso de deshacer en el editor activo. Sin renombrado físico de archivos |
| Enlaces del documento | `partial` | Enlaces directos o diferidos a archivos y SSH con comprobación de ruta. HTTPS con confirmación. Se excluyen los URI de comando |
| Colores y pistas | `partial` | Muestras, presentaciones, pistas con partes y resolución al pasar el cursor. Edición vinculada opcional. Sin comandos en las pistas ni expresiones regulares propias del proveedor |
| Resaltado semántico | `partial` | Proveedores de documento y rango, actualizaciones parciales, invalidación, `semanticTokenColors` y `semanticTokenScopes`. Sin tokens multilínea o solapados |
| Servidores de lenguaje | `partial` | El cliente de ESLint ejecuta su propio servidor. [Resultados en Linux](./extensions-public-corpus.md). El LSP integrado funciona en paralelo |
| Tareas | `partial` | Proveedores, resolución de tipos de extensión desde `tasks.json`, dependencias, procesos, shell y ejecución personalizada. Estado, cancelación y avisos con `problemMatchers` y `problemPatterns` al terminar. Visibilidad por extensión |
| Entorno de terminal | `partial` | `environmentVariableCollection` en memoria para terminales nuevas de la ventana local de confianza. Sin persistencia, SSH, entorno estricto ni cambios en sesiones abiertas |
| Terminales | `partial` | Terminales de sistema y pseudoterminales persistentes en el panel. API limitada a sesiones de la propia extensión en carpetas locales de confianza |
| Pruebas | `partial` | Árbol por controlador, perfiles, selección, ejecución continua, cancelación, resultados, navegación a fallos y cobertura por archivo con marcas en Monaco |
| Depuración | `partial` | `debuggers`, configuración con tareas de inicio y cierre, observadores, puntos de interrupción persistentes por carpeta y hasta ocho sesiones DAP locales por ventana. Sesiones hijas por DAP y por API, y configuraciones compuestas del proyecto. Un conjunto no puede contener otro ni iniciarse desde la API. Adaptador integrado y proceso por entrada estándar verificados |
| Tema activo | `partial` | `activeColorTheme` y eventos de cambio por identidad, con variantes claras, oscuras y de alto contraste |
| Marcas de editor | `partial` | Estilos, rangos móviles, texto virtual, ayuda y regla de desplazamiento. Sin imágenes ni CSS libre |
| Barra de estado | `partial` | Indicadores por prioridad, lado y selector, ayuda en texto, comandos de extensión y mensajes temporales. Colores e iconos parciales |
| Notebooks | `partial` | Editor visual de celdas, serializadores locales, eventos, guardado y restauración. Controladores por tipo, cancelación y salidas de extensión con módulos ES y mensajería. [Límites y pruebas](./extensions-phase8-progress.md) |
| Árboles | `partial` | Carga por ramas, selección, casillas, eventos, control de acceso y `TreeView.reveal` mediante `getParent`. [Estado de la integración](./extensions-phase6-progress.md) |
| Editores personalizados | `partial` | Selector **Abrir con…**, `vscode.openWith` de la propia extensión, texto con buffer compartido y documentos de solo lectura. Sin edición binaria |
| Webviews | `partial` | Paneles de una columna, vistas laterales por proveedor, restauración cifrada con serializador, recursos locales, mensajería JSON, estado y retención limitada en carpetas de confianza. [Política y pruebas](./extensions-phase8-progress.md) |
| Host remoto SSH | `partial` | [Selección por perfil y ejecución por carpeta y versión](./extensions-phase9-progress.md) de extensiones Node en un servidor POSIX. Archivos, edición, lenguaje y parte de la interfaz. Sin acceso al llavero ni a procesos del equipo local |
| Workspace Trust | `compatible` | Trust por workspace y Restricted Mode con política de activación honrada por el host: una extensión bloqueada ni siquiera viaja en el handshake. Safe Mode (`--disable-extensions` o decisión persistida) vacía el conjunto activable en el origen |
| Diagnóstico del proceso | `partial` | CPU y memoria del proceso Node compartido, actividad por área y extensión, activaciones, API faltantes, tiempos de espera, registros, historial por perfil y exportación de métricas. Los rechazos asíncronos con propietario se registran sin copiar el motivo original. Los fallos del proceso Node compartido se registran por separado |
| Extension Host (kernel) | `compatible` | `utilityProcess` con handshake, envelope RPC, heartbeat, backoff y circuit breaker; carga extensiones, activa por evento, ejecuta comandos y se diagnostica en la UI (estado, tiempos, fallos). Safe Mode disponible. El Hello World oficial corre sin modificar |

## Matriz objetivo por contribution point

La lista oficial evoluciona; el analyzer conservará claves desconocidas y las
reportará. Prioridad inicial:

| Grupo | Contribution points | Fase |
| --- | --- | --- |
| Apariencia/lenguaje básico | themes, snippets, languages, grammars, iconThemes, productIconThemes, colors, icons | M2 |
| Configuración/contexto | configuration, configurationDefaults, commands, keybindings, menus | M2 |
| Validación/build | jsonValidation, problemPatterns, problemMatchers, breakpoints | M5/M7 |
| Workbench | views, viewsContainers, viewsWelcome, walkthroughs | M6 |
| Lenguaje runtime | semanticTokenScopes y providers vía API | M5 |
| Debug/tasks/tests | debuggers, taskDefinitions y APIs runtime | M7 |
| UI avanzada | customEditors, notebooks, notebookRenderer | M8 |
| Auth/SCM | authentication y APIs runtime | M6 |
| Chat/LM | chatAgents, languageModelTools/providers y relacionados | Posterior a M8; diseño separado |

Referencia completa: [Contribution Points](https://code.visualstudio.com/api/references/contribution-points).

## Matriz objetivo por namespace API

| Orden | API | Alcance inicial |
| --- | --- | --- |
| 1 | Primitivas | Disposable, EventEmitter, Uri, Position, Range, Selection, Cancellation |
| 2 | commands | register/execute/getCommands y activación on-demand |
| 3 | workspace | folders, documents, fs, configuration, edits, watchers, trust |
| 4 | window | editors, messages, output, progress, status, quick input |
| 5 | languages | diagnostics y providers de lenguaje |
| 6 | env/extensions | identidad, host, clipboard, URIs, extension inventory |
| 7 | tasks/debug/tests | workflows de ejecución y DAP |
| 8 | scm/authentication | providers con consentimiento y storage seguro |
| 9 | notebooks/webviews | superficies aisladas y mensajería |

La referencia contractual se derivará de `vscode.d.ts` para la versión de API
objetivo publicada por Forge. No se copiará de memoria:
[VS Code API](https://code.visualstudio.com/api/references/vscode-api).

## Compatibility report por extensión

El analyzer producirá como mínimo:

```ts
interface CompatibilityReport {
  extensionId: string;
  extensionVersion: string;
  targetApiVersion: string;
  engineSatisfied: boolean;
  selectedHost: 'node-local' | 'node-remote' | 'web' | null;
  level: 'metadata' | 'declarative' | 'partial' | 'compatible' | 'degraded' | 'blocked';
  supportedContributions: string[];
  unsupportedContributions: string[];
  observedApiCalls: string[];
  unsupportedApiCalls: string[];
  activationEvents: string[];
  blockers: { code: string; message: string }[];
  lastVerifiedAt: string | null;
}
```

El análisis estático del manifiesto es una predicción. La evidencia runtime y las
pruebas contractuales son las que permiten elevar una extensión a `compatible`.

## Corpus de compatibilidad

Se mantendrán dos grupos:

### Fixtures controlados

Extensiones mínimas dentro del repositorio, una por capability y caso de error.
Son deterministas y forman la suite obligatoria de CI.

### Extensiones públicas representativas

El [registro de pruebas](./extensions-public-corpus.md) detalla resultados
por versión. El corpus utiliza ID y versión de Open VSX para themes, grammars,
formatters, linters, language servers, tree views, tasks, debuggers, webviews y
web extensions. No se actualizará automáticamente en CI sin revisar cambios.

## Reglas para comunicar compatibilidad

- No mostrar “compatible” por reconocer `main` o `contributes`.
- No sustituir una extensión por un CLI y presentarla como la misma extensión.
- Las integraciones especiales de agentes se etiquetan como integración Forge,
  no como ejecución de la extensión VS Code.
- Toda limitación por remoto, virtual workspace, trust, SO o arquitectura debe
  aparecer antes de activar.
- APIs unknown/proposed se muestran por nombre cuando sea seguro hacerlo.
