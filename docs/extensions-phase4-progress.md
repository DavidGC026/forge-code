# Extensiones: progreso del Milestone 4 (workspace, documentos y edición)

Última actualización: 2026-10-31

Diseño: [extensions-phase4-design.md](./extensions-phase4-design.md) · Milestone
anterior: [extensions-phase3-progress.md](./extensions-phase3-progress.md)

## Incremento 4.0 — `Uri`, workspace folders y `workspace.fs`

Completado (2026-08-22). Criterio de salida del diseño §7: *«Una fixture lee,
escribe y lista dentro del workspace; fuera falla tipado, y un workspace SSH
funciona igual»*.

- **Política de rutas** (`domain/file-access.ts`): pura, sin filesystem, para
  que la regla sea verificable. Una extensión alcanza el workspace (lectura y
  escritura), su directorio de instalación (**sólo lectura**: una extensión
  que reescribe su propio código deja sin sentido al instalador
  transaccional) y su almacenamiento. Fuera de ahí, `NoPermissions` con un
  mensaje que dice exactamente qué pasó. La contención exige frontera de
  separador: `/home/dev/project-2` no está dentro de `/home/dev/project`,
  por mucho que la cadena lo sugiera.
- **Desviación consciente de VS Code**, documentada en el diseño §3: allí
  `workspace.fs` alcanza cualquier ruta del sistema. El gate de seguridad de
  este proyecto parte de que una extensión instalada no es confiable por
  estarlo, y una API de ficheros sin límites convierte a cualquier extensión
  comprometida en un exfiltrador. El rechazo se **reporta**, así que si una
  extensión real necesita más, aparece con un caso delante en lugar de
  ampliarse por si acaso.
- **Autorización sobre el realpath**, no sobre la cadena: `path.resolve` no
  sigue symlinks y el filesystem sí, así que un enlace que apunta fuera del
  workspace se rechaza aunque la ruta parezca contenida. Es la misma regla
  que aplica el loader desde el 3.2.
- **`rename` y `copy` autorizan los dos extremos.** Leer de un sitio
  permitido y escribir en uno prohibido es justo la exfiltración que la
  política existe para impedir.
- **El filesystem es un puerto** (`ExtensionFileSystemPort`). El adaptador de
  Node traduce errno a los códigos de `FileSystemError` que las extensiones
  capturan (`FileNotFound`, `FileExists`, `FileNotADirectory`…), y las rutas
  remotas van por un puente SSH que main inyecta con los mismos helpers que
  ya usa el workbench. Sin puente configurado, una URI remota falla
  `Unavailable` en vez de resolverse contra el disco local — que es como una
  extensión acabaría leyendo los archivos de la máquina equivocada.
- **Host**: `workspace.fs` completo (`stat`, `readFile`, `writeFile`,
  `readDirectory`, `createDirectory`, `delete`, `rename`, `copy`),
  `FileSystemError` como clase real con sus constructores estáticos,
  `workspaceFolders`, `name`, `getWorkspaceFolder` y `asRelativePath`. Los
  bytes viajan en base64 porque sobreviven a cualquier transporte; un typed
  array no. `readDirectory` devuelve tuplas `[nombre, tipo]`, que es lo que
  las extensiones desestructuran.
- **Un solo workspace folder**, reportado como array de uno. Forge abre una
  carpeta cada vez; fingir multi-root haría que el código de la extensión
  pareciera correcto hoy y fallara el día que existan varias.

Pruebas añadidas (19 casos; la suite pasa de 291 a 310 tests):
`tests/extensions/workspace-fs.test.cjs` (18: frontera de separador,
los tres ámbitos y su modo, escritura rechazada en el directorio de
instalación, refusal reportado sin tocar el disco, symlink que escapa,
`rename`/`copy` con ambos extremos, operación desconocida, round-trip del
adaptador, traducción de errno, directorio no vacío, URI remota sin puente y
con él, y la facade del host con base64, tuplas y reconstrucción del error) y
`extension-host.test.cjs` (+1: la fixture `filesystem` escribiendo de verdad
en un workspace temporal a través del protocolo completo).

### Decisiones del incremento 4.0

- **La política es dominio puro y se prueba sin disco.** Es la parte que, si
  se equivoca, se equivoca en silencio y a favor del atacante.
- **Sólo lectura en el directorio de la extensión.** Cualquier otra cosa
  entra en conflicto con la instalación transaccional del Milestone 1.
- **La URI remota no cae al filesystem local.** Un fallo tipado es
  recuperable; leer la máquina equivocada, no.
- **El host tiene Node completo y puede saltarse esto con `require('fs')`.**
  No es contradictorio: lo que se define aquí es el contrato de la API
  soportada, para que el día que exista un sandbox real (Milestone 9) no haya
  que romper extensiones para aplicarlo.

## Incremento 4.1 — espejo de documentos y `workspace.textDocuments`

Completado (2026-08-22). Criterio de salida del diseño §7: *«Una fixture ve
el buffer sucio, no el disco, y recibe open/change/save/close»*.

- **`DocumentMirror`** (application): réplica en main de los buffers del
  renderer. Su única razón de existir es responder bien a una pregunta —qué
  ve el usuario en este archivo ahora— y por eso `contentOf` devuelve `null`
  cuando el archivo no está abierto: sólo entonces se cae al disco.
- **Las versiones las emite el renderer**, nunca main. Son lo que hará
  verificable la `WorkspaceEdit` del 4.3, y una versión inventada aquí
  validaría una edición contra una revisión que nunca existió. Un `change`
  con versión igual o anterior se **descarta con explicación**, igual que uno
  de un documento que nunca se abrió: el espejo prefiere quedarse corto a
  inventar.
- **`TextDocument`** (host): `getText`, `lineAt`, `offsetAt`, `positionAt`,
  `getWordRangeAtPosition`, `validateRange`. Todo se calcula en el host
  porque son las llamadas que ocurren en bucle — un linter sobre 2000 líneas
  serían 2000 round-trips. El índice de líneas se recalcula al cambiar el
  contenido, no por llamada, y `positionAt` hace búsqueda binaria.
- **Instancia estable**: un `change` actualiza el documento que la extensión
  ya tiene, no lo sustituye. Devolver un objeto nuevo congelaría la vista de
  quien lo guardó en `onDidOpenTextDocument`, sin ningún error que lo
  explicara.
- **`Position`, `Range` y `Selection`** como primitivas inmutables, con la
  normalización de VS Code (un rango construido al revés se ordena solo) y
  `Selection` conservando de qué lado está el cursor. `Range` sólo se congela
  cuando es realmente un `Range`: `Selection` lo extiende y aún tiene campos
  que asignar — un fallo que la primera versión tuvo y las pruebas
  destaparon.
- **`DocumentSyncService`** (renderer): versiones monótonas, *debounce* de
  los cambios, contenido completo, y `flush` antes de un guardado para que
  `onDidSaveTextDocument` vea el texto guardado y no el anterior. Un
  contenido idéntico no es un cambio: en Forge los agentes escriben en los
  buffers mediante streaming, y sin esa comprobación cada escritura
  programática sería un evento.
- **`openTextDocument`** de un archivo sin pestaña lo lee del disco **sin**
  abrirla, bajo la misma política de rutas que `workspace.fs` — abrir un
  documento no puede ser la forma de rodearla.
- El espejo se alimenta desde donde el editor ya sincronizaba con el
  servidor de lenguaje, y cubre **todos** los buffers de texto, no sólo los
  que un LSP entiende: a una extensión puede importarle cualquier archivo.

Pruebas añadidas (26 casos; la suite pasa de 310 a 336 tests):
`tests/extensions/documents.test.cjs` (25: primitivas, documento vacío con
una línea, CRLF, clamp de offsets, palabra bajo el cursor, ciclo del
registry con instancia estable, reapertura tratada como cambio, cambio
huérfano descartado, `reset` que siembra sin eventos, el espejo devolviendo
el buffer sucio, evento obsoleto descartado, host caído que no rompe la
escritura del usuario, validación en el borde, y el servicio del renderer:
debounce, contenido idéntico ignorado, flush al guardar, versiones
monótonas, reconciliación de pestañas y cierre que cancela lo pendiente) y
`extension-host.test.cjs` (+1: la fixture `documents` viendo el ciclo
completo por el protocolo, incluida la revisión sin guardar).

### Decisiones del incremento 4.1

- **Contenido completo con debounce, no deltas.** Corrige el diseño inicial
  y está anotado allí: es la estrategia con la que el editor ya sincroniza
  con el LSP, y un segundo protocolo para el mismo texto significaría dos
  fuentes de verdad. Los deltas llegarán cuando haya una medida que los pida.
- **El espejo descarta lo dudoso.** Un evento obsoleto o huérfano no se
  aplica: es preferible que el host vaya un instante por detrás a que
  retroceda a una revisión que el usuario ya no tiene.
- **Un fallo al notificar al host no interrumpe al usuario.** Escribir en el
  editor no puede fallar porque una extensión esté reiniciándose.

## Incremento 4.2 — editores, selección y `showTextDocument`

Completado (2026-08-22). Criterio de salida del diseño §7: *«Una fixture lee
la selección y abre un documento sin robar el foco»*.

- **`EditorRegistry`** (host): `window.activeTextEditor`,
  `visibleTextEditors` y los eventos de foco, selección y visibilidad. Un
  editor es una **vista** de un documento, así que su `document` es el mismo
  objeto que la extensión ya tiene de `workspace.textDocuments`; un editor
  cuyo documento el host no conoce se descarta en vez de inventarse.
- **La instancia del editor también es estable.** Cambiar la selección
  actualiza el editor que la extensión guardó, no lo sustituye.
- **El layout viaja entero en cada cambio**, no como stream de movimientos:
  hay un puñado de editores, y reconciliar una lista es mucho más fácil de
  acertar. El servicio del renderer compara con lo último enviado y **no
  republica** si nada cambió — el caret dispara eventos en cada pulsación, y
  sin eso el canal más ruidoso de la aplicación sería el que no lleva
  información.
- **Conversión de coordenadas en un solo sitio**: Monaco es 1-based y la API
  de VS Code 0-based. Se traduce al publicar, para que ningún consumidor
  tenga que recordarlo.
- **`showTextDocument`** cruza al renderer y **espera**: la promesa de la
  extensión se resuelve cuando la pestaña existe de verdad. `preserveFocus`
  se honra —revelar un documento en segundo plano no roba el cursor— y la
  espera tiene tope: un renderer que no conteste no puede dejar a la
  extensión colgada el resto de la sesión.
- **La política de rutas también aplica a revelar**: `editors.show` hace
  `stat` bajo las mismas reglas que `workspace.fs`, porque abrir un documento
  no puede ser la forma de rodear lo que el sistema de archivos rechaza.
- **`editor.edit()` no está**, y se nota a propósito: pertenece al 4.3 con el
  resto de la maquinaria de edición, y un edit builder a medias sería peor
  que un `UnsupportedApiError` honesto.

Pruebas añadidas (11 casos; la suite pasa de 336 a 347 tests):
`documents.test.cjs` (+9: editor con su caret y foco, instancia estable,
sync idéntico que no dispara nada, editor sin documento descartado, cierre
que limpia el activo, multi-cursor con el primario primero, constructor del
layout, ruta activa inexistente reportada como «sin foco» y servicio que sólo
envía lo que cambió) y `extension-host.test.cjs` (+2: la fixture leyendo el
texto bajo la selección y siguiendo el foco por el protocolo, y
`showTextDocument` con `preserveFocus` viajando a main).

### Decisiones del incremento 4.2

- **El layout se publica entero y se deduplica.** Es la respuesta a que el
  caret cambie constantemente: barato de construir, y el que no cambia no
  cruza.
- **Sin documento no hay editor.** `editor.document` tiene que ser el objeto
  que la extensión ya conoce; cualquier otra cosa produce dos vistas del
  mismo archivo que no se comparan iguales.
- **`showTextDocument` espera al renderer.** Una promesa que resuelve antes
  de que el editor exista hace que la línea siguiente de la extensión —leer
  `activeTextEditor`— falle de forma intermitente.

## Incremento 4.3 — `WorkspaceEdit`, `applyEdit` y version checks

Completado (2026-08-22). Criterio de salida del diseño §7: *«Edición
multiarchivo aplicada en un undo; versión desfasada rechaza entera»*. Es el
incremento que cierra el bucle: hasta aquí las extensiones observaban el
trabajo del usuario, y desde aquí lo modifican.

- **Aplicación de ediciones como cómputo puro** (`domain/text-edits.ts`): las
  posiciones se resuelven contra el texto **original** y se aplican de atrás
  hacia adelante, que es lo que mantiene válidas unas coordenadas calculadas
  sobre una revisión mientras el texto se desplaza. Las ediciones que se
  **solapan se rechazan, nunca se fusionan**: dos ediciones sobre el mismo
  tramo no tienen resultado definido, y elegir una en silencio corrompería
  una refactorización de forma invisible hasta mucho después. Las que se
  tocan (un insert al final de un replace) sí son válidas, y dos inserts en
  el mismo punto respetan el orden en que se declararon.
- **Todo o nada** (`WorkspaceEditService`): primero se valida el conjunto
  entero —política de rutas, versiones, solapes— y sólo después se escribe
  algo. Aplicar la mitad de una refactorización multiarchivo deja al usuario
  con código que no compila y sin forma de saber qué pasó.
- **El version check es el motivo de que el 4.1 hiciera viajar versiones.**
  Si el usuario escribió mientras la extensión pensaba, la edición se rechaza
  con la versión que se esperaba y la que hay. Un `version: null` salta la
  comprobación, como VS Code permite para archivos que no estaban abiertos.
- **Un archivo abierto se edita en su buffer**, en una sola operación de
  Monaco (`pushStackElement` a ambos lados), así que el usuario deshace la
  refactorización entera con un Ctrl+Z. Uno cerrado se escribe en disco por
  el mismo puerto de filesystem que todo lo demás, con la misma política.
- **Un límite declarado, no escondido**: entre el editor y el disco no hay
  transacción. Si una escritura falla después de que otra haya tenido éxito,
  se reporta qué se aplicó en vez de fingir atomicidad que no existe.
- **`editor.edit()` y `workspace.applyEdit` comparten camino.** Dos rutas
  hacia el buffer significarían dos formas de saltarse el version check.
- **Operaciones de archivo** (`createFile`, `deleteFile`, `renameFile`)
  **lanzan** y remiten a `workspace.fs`, en vez de recogerse y descartarse en
  silencio, que dejaría a la extensión creyendo que renombró algo.
- El renderer aplica con la misma aritmética que main validó, y hay una
  prueba que compara ambas implementaciones sobre el mismo caso: una
  divergencia ahí escribiría en el buffer algo distinto de lo aprobado.

Pruebas añadidas (26 casos; la suite pasa de 347 a 373 tests):
`workspace-edit.test.cjs` (25: aplicación pura con sus reglas de orden,
solape, contacto, rango invertido, clamp y multilínea; equivalencia entre las
dos implementaciones; servicio con edición multiarchivo abierta+cerrada,
versión desfasada que no toca nada, solape que aborta antes de escribir, ruta
fuera de política, `version: null`, renderer que falla reportando lo hecho,
payload malformado y edición vacía; y los contenedores del host) y
`extension-host.test.cjs` (+1: la fixture `editing` renombrando en dos
archivos por el protocolo completo, y el mismo cambio rechazado tras teclear
el usuario).

### Decisiones del incremento 4.3

- **Validar entero, luego aplicar.** Es lo que convierte «todo o nada» en una
  propiedad del código y no en una intención.
- **El solape se rechaza.** Cualquier otra política produce resultados que
  dependen del orden interno, y eso es indistinguible de un bug aleatorio.
- **Un solo camino hacia el buffer.** `editor.edit()` no es un atajo: pasa
  por la misma verificación de versión.
- **La falta de transacción se dice.** Entre disco y editor no la hay;
  reportar qué se aplicó es más útil que un `false` que oculta el estado.

## Incremento 4.4 — watchers y búsquedas cancelables

Completado (2026-10-31). `workspace.createFileSystemWatcher` observa creaciones,
cambios y eliminaciones; `workspace.findFiles` devuelve `Uri[]` y acepta
`CancellationToken`, glob de exclusión y `maxResults`. Se expone
`RelativePattern` con base string, URI o workspace folder.

- **IO en main, propiedad por extensión.** `WorkspaceFilesService` comparte
  el puerto de `workspace.fs`, con el mismo adaptador local/SSH y la misma
  autorización. El runtime libera recursos incluso cuando la extensión
  olvida `context.subscriptions` o su `deactivate()` lanza una excepción.
  Fallar al activar también limpia registros pendientes. Stop, restart y
  crash invalidan todos los recursos de la generación desde main.
- **Cancelación efectiva.** El host rechaza con `CancellationError` de
  inmediato y envía el id de búsqueda a main; el recorrido comprueba la
  cancelación después de cada IO y cede el event loop periódicamente.
  Una operación de filesystem/SSH que ya empezó puede terminar, pero no
  inicia otra después de reconocer la cancelación. Los ids de búsquedas
  canceladas por cleanup quedan libres aunque ese IO siga pendiente.
- **Polls serializados, cada segundo después del anterior.** Se crea una
  instantánea inicial silenciosa y se comparan metadatos para publicar
  eventos de archivos y carpetas. Un fallo de transporte conserva la última
  instantánea completa: desconectarse no se presenta como borrar archivos.
  Los flags `ignoreCreateEvents`, `ignoreChangeEvents`, `ignoreDeleteEvents`
  se aplican en main y host; `dispose()` es idempotente y corta eventos tardíos.
- **Política de rutas y enlaces.** Cada raíz y cada entrada se autorizan
  sobre su ruta canónica. Los recorridos omiten symlinks y nombres de
  proveedor que sean rutas o contengan NUL. `findFiles` se restringe al
  workspace; un watcher con `RelativePattern` puede usar además el directorio
  de instalación propio o su storage, bajo la política existente. También
  se cerró la escritura de un archivo nuevo mediante un padre symlink o un
  enlace colgante que apunta fuera del workspace. Los scopes se canonicalizan
  para aceptar una carpeta de trabajo abierta mediante symlink, y un fallo
  de resolución ya no cae a la ruta textual.
- **Globs sin backtracking.** Matching dinámico, con trabajo proporcional a
  tokens × longitud de ruta, para `*`, `**`, `?`, alternancias y clases ASCII.
  Se rechazan patrones absolutos, traversal, llaves anidadas y más de 64
  alternativas. Los nombres SSH se decodifican para comparar con el glob,
  conservando scheme, authority y encoding al realizar IO.
- **Exclusiones.** `undefined` usa entradas booleanas `true` de
  `files.exclude`; `null` no aplica exclusiones; un glob explícito sustituye
  las predeterminadas. Los objetos condicionales de `files.exclude` no se
  implementan todavía. No se aplica `search.exclude`.
- **Bridge SSH verificable.** `remote-file-system-observer` concentra los
  comandos de observación con quoting de shell, `realpath`, `stat` con
  precisión de milisegundos y `find -P` con nombres delimitados por NUL. No se
  pierden comillas, saltos de línea, porcentajes ni espacios finales, y se
  identifica el tipo symlink. Un puente sin canonicalización responde
  `Unavailable`; ninguna URI remota cae al filesystem local.

### Límites y verificación del incremento 4.4

Polling puede perder cambios que ocurran y se deshagan entre instantáneas,
incluyendo archivos de vida muy breve y escrituras que conserven todos los
metadatos. No es un stream de eventos del kernel. Hay un máximo de 64 watchers
por extensión, 20000 entradas y 64 niveles por recorrido; exceder el recorrido
falla explícitamente, sin entregar una instantánea parcial. El glob admite
hasta 1024 caracteres y 64 asteriscos. No se siguen enlaces dentro del árbol
ni se promete un sandbox frente a Node completo o carreras de cambios en el
filesystem. SSH requiere herramientas GNU (`realpath -m -z`, `find -printf`,
`stat -c`); esta entrega no usó ninguna conexión SSH real.

Pruebas nuevas: 27 casos en `workspace-files.test.cjs` (25) y
`remote-file-system-observer.test.cjs` (2). Incluyen una fixture `watching`
ejecutada por el protocolo completo, cleanup sin subscriptions, hook de
desactivación que falla, activación fallida, restart/crash, cancelación con IO
pendiente, aislamiento de owners e ids, snapshot incompleto, límites,
symlinks reales —incluido enlace colgante—, workspace raíz mediante symlink,
URI SSH con authority y nombres difíciles, glob adversarial y ejecución de los
comandos SSH de producción contra un directorio temporal mediante un runner
local inyectado. Build Electron y 118 casos focalizados pasaron.

### Corrección de integración detectada en Electron real

La facade copiaba namespaces mediante spread y evaluaba sus getters al
activar la extensión. Si entonces no había pestañas, `workspace.textDocuments`
permanecía vacío al abrirlas después; los getters de editor activo y editores
visibles sufrían el mismo problema. Ahora conserva los descriptores de
propiedades y consulta el estado vigente en cada acceso. Una regresión por
el protocolo completo activa con documentos/editores vacíos, abre y modifica
un buffer, cambia el foco y cierra todo, comprobando esos getters después de
cada transición. La corrección conserva el protocolo de sincronización.
Además, el hook del editor publica ahora los
documentos antes de su layout: el host descarta vistas sin documento, y el
orden anterior dejaba el editor activo vacío hasta otro movimiento de caret.
Una prueba del hook real, con servicios y registries reales, verifica que
un buffer recién abierto llega junto con su primer editor y conserva su texto
sin guardar.

## Incremento 4.5 — interacción con el editor

Verificado el 29 de diciembre de 2026 en Linux con la aplicación empaquetada y
un perfil de prueba. El VSIX de `tests/fixtures/extensions/host/workbench` se
ejecutó en el proceso de extensiones. `fixture.pick` conservó la identidad de
dos entradas con el mismo nombre, incluso después de filtrarlas por región y
esperar más de cinco segundos. El validador rechazó una letra y aceptó el nombre
completo. **Salida** mostró el resultado y se pudo limpiar. También se probaron
Escape, cancelación al 25 %, denegación y autorización por separado de escritura
y lectura del portapapeles y reinicio con una pregunta abierta.

- El host retiene objetos, funciones y tokens. `WorkbenchUi` asigna claves
  por recurso y comprueba propietario, tipo y tamaño. Al desactivar una
  extensión se liberan sus controles. Cerrar la ventana cancela sus preguntas.
- El renderer recibe texto plano, índices y progreso. El contenido del
  portapapeles viaja entre main y la extensión. Main comprueba la confianza
  antes de preguntar y de nuevo al aceptar. El diálogo identifica al solicitante.
- Las preguntas vencen a los tres minutos. Una petición interactiva identifica
  el comando o activación al que pertenece y permite esperar su respuesta.
  Las peticiones simultáneas conservan sus plazos. El máximo agregado para
  preguntas sucesivas es de diez minutos desde la primera interacción.
- Se admiten 32 controles por extensión, 96 en total y una pregunta
  pendiente por extensión. El progreso se presenta como notificación.
  Los canales conservan los últimos 128 Ki caracteres y agrupan las escrituras.
  Los registros tienen nivel informativo fijo.
- Al restaurar la ventana, Forge resuelve la carpeta antes de calcular
  las extensiones activables. Cada generación vuelve a evaluar el arranque,
  las coincidencias de archivos y los lenguajes abiertos.

### Recarga de extensiones

`HostSession` serializa los cambios de instalación, carpeta y permisos.
Retirar la confianza invalida la generación antes de esperar a que salga.
La búsqueda de archivos y las respuestas de activación antiguas se descartan.
Los buffers cambiados durante el arranque se sincronizan antes de activar.

El VSIX de controles omite `activationEvents`. La prueba en Linux ejecutó
sus comandos desde cero y tras reiniciar. En un perfil temporal también
se comprobó que cambiar de carpeta, habilitar, deshabilitar, entrar y salir
del modo seguro, revocar y conceder confianza y desinstalar afectan al host
sin cerrar la aplicación.

## Incremento 4.6 — secretos de extensión

`context.secrets` implementa `get`, `store`, `delete` y `onDidChange`. Main
autoriza al propietario de la generación activa y exige una carpeta de
confianza. El renderer no recibe estos mensajes RPC. Tanto el nombre como el
valor se cifran con [safeStorage de Electron](https://www.electronjs.org/docs/latest/api/safe-storage).
En Linux solo se admiten los proveedores de llavero conocidos. La ausencia
de un proveedor seguro, un archivo ilegible o una carpeta con permisos
abiertos impiden escribir.

El directorio `userData/extension-secrets` usa permisos 0700 en sistemas
POSIX. Cada extensión tiene un archivo cifrado 0600, separado del estado
ordinario, con sustitución atómica y una comprobación interna del propietario.
Se conservan hasta 1024 entradas, con 1024 caracteres por clave, 64 Ki
caracteres por valor y un MiB por archivo. Eliminar la última clave retira
el archivo. Como el estado global, los datos persisten entre versiones y
reinstalaciones. La API comunica cambios locales confirmados.

`globalState` y `workspaceState` siguen siendo JSON. Las escrituras usan un
temporal exclusivo y se publican en memoria después de persistir. Nunca se
deben usar para credenciales.

### Verificación del 29 de diciembre de 2026

- Linux, Electron 28, perfil temporal y bus de sesión y llavero GNOME
  aislados. El VSIX de `tests/fixtures/extensions/host/secrets` creó una
  entrada sintética. Al repetir la escritura se mantuvo un único evento.
  La lectura funcionó después de reiniciar el host y después de relanzar
  la aplicación empaquetada. El archivo tenía permisos 0600 y desapareció
  al borrar la entrada.
- El nombre y el valor de prueba se buscaron en el perfil y el registro
  del proceso tanto en UTF-8 como en UTF-16LE. No se encontraron en claro.
  Con `--password-store=basic` la operación falló sin crear el archivo.
- La suite usa un doble de almacenamiento opaco para probar separación por
  propietario, cancelación de acceso, archivos intercambiados y errores.
  Falta comprobar los llaveros reales de macOS, Windows y KDE.

El host Node conserva las facultades del usuario del sistema. El cifrado en
reposo y la validación de este canal no aíslan código Node malicioso dentro
de un proceso compartido. Instala únicamente extensiones de confianza.

### Guardado y sincronización con el editor

El VSIX `save` se probó en dos archivos de un perfil temporal. La edición
de la pestaña visible y la de segundo plano llegaron al disco. La segunda
conservó el foco en la primera. Se rechazó una ruta fuera de la carpeta.
Al cambiar un archivo en disco antes de llamar a `workspace.saveAll()`,
la operación devolvió `false`, preservó el cambio externo y dejó el buffer
pendiente para resolver el conflicto mediante Guardar.

Cada edición y guardado conserva el propietario de la llamada asíncrona.
Forge vuelve a comprobar el texto recibido por la ventana que mantiene
el buffer. Los archivos cerrados pasan por la misma escritura condicional
que el editor. Un fallo de E/S entre dos escrituras puede dejar cambios
parciales y se informa de las rutas ya aplicadas. Los eventos de documento
incluyen un reemplazo por revisión sincronizada, preservando CRLF y pares
sustitutos UTF-16. La ruta SSH mantiene su autoridad en documentos y ediciones.

## Continuación

El siguiente bloque incorpora diagnósticos y proveedores de lenguaje en Monaco.

## Controles de entrada persistentes

`window.createInputBox` y `window.createQuickPick` permiten mantener el
control abierto al aceptar, modificarlo desde la extensión, pasar al
siguiente paso y volver con `QuickInputButtons.Back`. Los controles
admiten mensajes de validación, estado ocupado, botones generales y por
elemento, filtro y selección múltiple. Se muestran iconos del tema y un
símbolo de sustitución para imágenes externas.

El host conserva la identidad de cada elemento y de sus botones. La
interfaz solo transmite texto e índices validados. Cada apertura tiene
una clave nueva y un cambio de lista invalida los índices anteriores.
La extensión puede ocultar y reutilizar el control o liberarlo. Al
reiniciar el host se descarta la interacción. Las preguntas conservan
el límite de tres minutos y la política de contraseñas del entorno SSH.

`tests/smoke/quick.cjs` recorre dos pasos en una ventana mientras otra
está abierta. Comprueba la validación, el regreso al primer paso, los
botones por elemento, los cambios de título y filtro, Escape y la
limpieza al reiniciar. Los contratos también cubren mensajes obsoletos
y extensiones simultáneas. La prueba de API ausente utiliza ahora
`window.registerTerminalLinkProvider`.

## Participantes del guardado

Antes de guardar un documento de texto de una carpeta de confianza,
Forge anuncia `workspace.onWillSaveTextDocument` con motivo manual o
automático. Cada extensión activa puede aportar promesas de ediciones con
`waitUntil` durante el evento. Se esperan hasta 1200 ms. La selección de
participantes incluye los procesos que ya están activos. En SSH solo se
comunica el documento si pertenece al destino y la carpeta autorizados.

El proceso principal vuelve a comprobar los permisos, la generación,
la versión y los rangos. Solo admite cambios al archivo actual. Un
conjunto incompatible se descarta. En el editor activo las ediciones
se agrupan para deshacerlas juntas. Si llega texto nuevo durante la
preparación, se conserva el borrador y se detiene esa escritura. Se
mantienen las comprobaciones de conflicto con el disco del guardado
ordinario. Los cuadernos y editores personalizados siguen su propio flujo.

`tests/smoke/activation.cjs` verifica el recorrido completo con un VSIX
que aporta una edición asíncrona y compara el texto final en Monaco, disco
y el evento posterior. Los contratos cubren espera acotada, dos propietarios,
revocación de la sesión, cambios concurrentes y guardado recursivo.

### Configuración por lenguaje

Un ajuste declarado con `scope: "language-overridable"` permite excepciones
por lenguaje en el perfil y en `.forge/settings.json`. La pestaña
**Configuración** de una extensión instalada permite elegir el lenguaje y
el destino de los cambios. Volver a **General** conserva los bloques.
La escritura de una clave deja intactas las demás.

```json
{
  "sample.width": 2,
  "[javascript][typescript]": { "sample.width": 4 },
  "[javascript]": { "sample.width": 6 }
}
```

El ajuste específico de JavaScript gana al combinado. Para un selector
se aplican los valores del manifiesto, del usuario y de la carpeta. Los
objetos combinan propiedades y las listas se reemplazan. Se aceptan hasta
16 identificadores por selector y 128 bloques por clave. La API admite
`getConfiguration` con documento, URI de un documento abierto u objeto
con `languageId`, `inspect` con los valores de cada ámbito y `languageIds`,
y el cuarto argumento de `update`. Las notificaciones distinguen cambios
por lenguaje. La extensión solo modifica claves propias, válidas y
declaradas, en una carpeta de confianza. Las restricciones de lectura de
la carpeta también cubren los bloques de lenguaje.

`tests/smoke/settings.cjs` comprueba los dos lenguajes, la edición desde
el host y la interfaz y la persistencia al recargar. El host SSH mantiene
sus preferencias explícitas de conexión.
