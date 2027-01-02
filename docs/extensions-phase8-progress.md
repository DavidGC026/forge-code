# Vistas y editores de extensiones

## 8.1 — Paneles web

`window.createWebviewPanel` abre una pestaña en la columna solicitada.
La API ofrece título, HTML, opciones, `reveal`, visibilidad, cierre y mensajes
JSON. El proceso principal asocia la pestaña a su ventana, a la extensión y
a la generación del host. El renderer recibe el título, propietario y estado
de carga. La vista usa otro documento y otra sesión en memoria mediante
`BrowserView` de Electron 28. La interfaz de montaje está separada de las
reglas de acceso para poder cambiar el componente nativo al migrar Electron.

Se requiere una carpeta local de confianza. Cada vista tiene un origen
aleatorio `forge-view`, sandbox, aislamiento de contexto y un preload limitado.
Los scripts requieren `enableScripts`. Se permiten archivos del mismo origen
y scripts con el nonce de `webview.cspNonce`, una propiedad de Forge. La
extensión puede limitar aún más la CSP con su propia etiqueta `meta`.
Quedan bloqueados los scripts inline sin nonce, los atributos de evento,
`eval`, la navegación, las ventanas nuevas, las solicitudes de red, las
descargas, los marcos, los formularios y los permisos de dispositivos.

`asWebviewUri` conserva las rutas relativas de estilos y módulos. Por defecto
las raíces son la extensión y la carpeta abierta. `localResourceRoots` puede
reducirlas y una lista vacía bloquea todos los recursos locales. Se comprueban
la ruta original, la ruta real y los permisos de lectura. Se admiten imágenes,
fuentes, CSS, JSON y JavaScript, hasta 8 MiB por recurso. Persisten los límites
de las verificaciones de ruta ante cambios simultáneos en el sistema de
archivos y la capacidad de las extensiones Node de ejecutar código.

Un clic de usuario en un enlace HTTPS requiere confirmación nativa. Los
enlaces `command:` requieren una lista explícita en `enableCommandUris`, que
el comando pertenezca a la misma extensión y que el usuario lo confirme.
El booleano `true` por sí solo no habilita comandos.

`acquireVsCodeApi()` se obtiene una vez por documento y ofrece
`postMessage`, `getState` y `setState`. Al ocultarse se desmonta la vista y
se conserva el estado en memoria. Con `retainContextWhenHidden` sobreviven
hasta tres vistas ocultas. Se admiten 24 paneles, ocho por extensión.
Los límites son 2 097 152 caracteres de HTML, 524 288 por mensaje y
131 072 de estado. La cola de arranque admite hasta 32 mensajes y
1 048 576 caracteres. Sin búsqueda integrada, puertos reenviados ni
transferencia de binarios por el puente.

### Comprobaciones

`tests/extensions/webviews.test.cjs` verifica orígenes, raíces, permisos,
propietarios, revocación, estado, cuotas y eventos tardíos. La prueba de
escritorio `tests/smoke/webviews.cjs` instala el VSIX local de ensayo en
un perfil temporal y comprueba en Linux la carga de un script con espacio
en el nombre, el bloqueo de otros recursos, el aislamiento del DOM y de
Node, los mensajes, la retención y la revocación de confianza. También se
comprobaron el diálogo de consentimiento, la paleta y Ctrl+W con foco en
la vista en el editor empaquetado.

## 8.2 — Vistas laterales

`window.registerWebviewViewProvider` resuelve las entradas con
`type: "webview"` de `contributes.views`. La sección usa las mismas
condiciones, acciones de título y contenedores que los árboles y la
activación `onView` es implícita. Las solicitudes simultáneas se agrupan
por extensión, tipo y ventana. Un registro desechado o una ventana cerrada
invalida el resultado pendiente.

La vista admite título, descripción, contador, `show`, visibilidad y
cierre. Al contraer se conserva el estado JSON. El VSIX de prueba
`webside` comprueba la activación al abrir Bitácora, el registro del
Explorador y el regreso a la vista sin alterar la pestaña seleccionada.
También se verificó la presentación simultánea de un panel de editor y
una vista del Explorador en Linux.

## 8.3 — Recuperación de paneles

Una extensión que declara `onWebviewPanel:tipo` y registra
`window.registerWebviewPanelSerializer` puede reconstruir sus paneles al
reiniciar el host, recargar la interfaz o volver a abrir el mismo proyecto.
`deserializeWebviewPanel` recibe el nuevo panel y el último estado JSON.
La vista lateral recibe su estado al resolverla. Cerrar una pestaña
explícitamente elimina su registro. El modo restringido impide recuperar
las vistas. Tras una caída automática del proceso se omite la recuperación
de paneles para evitar un ciclo de fallos.

`WebviewHistory` separa cada grupo por carpeta, propietario y directorio de
instalación. Incluye título, tipo, identificador, clase y estado. La extensión
vuelve a generar el HTML, las raíces y las opciones en un origen nuevo.
El límite es de 16 entradas y 900 KiB serializados por grupo. Los cambios se
agrupan durante 200 ms y se vacían al cerrar la ventana o cambiar de host.

El almacenamiento usa `safeStorage` y un directorio privado propio. Si el
llavero falla o Linux usa el backend básico, la recuperación solo funciona
en memoria durante la sesión. El estado de la vista sigue siendo accesible
para su extensión. Los secretos corresponden a `context.secrets`.

`tests/smoke/recovery.cjs` verifica el reinicio del host y el cierre explícito
sin llavero. Con un llavero temporal de GNOME se comprobó también el retorno
de la libreta en otro proceso de Forge, la recarga del renderer y la eliminación
del archivo cifrado al cerrar el último panel.

## 8.4 — Editores personalizados

`contributes.customEditors` admite `viewType`, `displayName`, patrones de
archivo y prioridad `default` u `option`. La apertura habitual desde el
Explorador y la búsqueda rápida utiliza el único editor predeterminado o
muestra la elección si coinciden varios. El menú **Abrir con…** también
ofrece los opcionales y el editor de Forge. Los saltos a líneas concretas
usan el editor de texto. La activación `onCustomEditor:tipo` es implícita.

`window.registerCustomEditorProvider` admite dos contratos.

- Un `CustomTextEditorProvider` recibe el mismo `TextDocument` que se
  sincroniza con el editor. Las modificaciones mediante `WorkspaceEdit`
  cambian la pestaña. Se conservan el indicador de cambios, el guardado
  automático, el control de conflictos y la pregunta al cerrar. El botón
  **Volver al editor de texto** mantiene el contenido. Se admiten archivos
  UTF-8 sin bytes nulos de hasta 8 MiB.
- Un `CustomReadonlyEditorProvider` puede leer el archivo como bytes en
  `openCustomDocument` y dibujarlo en `resolveCustomEditor`. La vista se
  identifica como de solo lectura y cierra el documento con `dispose`.
  Se admiten archivos locales de hasta 64 MiB. Quedan fuera la edición
  binaria, los respaldos de documentos binarios y los grupos divididos.

El comando `vscode.openWith` acepta una URI local y el tipo declarado por la
extensión que lo invoca. La comprobación de tipo, archivo y confianza se
repite al recuperar la pestaña. La versión de texto se obtiene de la ventana
propietaria. Al recargar se restablece primero la carpeta de esa ventana y
luego sus editores. La recuperación guarda la referencia al recurso y el
estado de presentación. Los cambios pendientes siguen en el buffer de Forge
y se confirman al salir.

`tests/smoke/editors.cjs` utiliza el VSIX de ensayo `custom`. Se probaron
una edición sin guardar, la cancelación del cierre, el reinicio del host, el
guardado, la conmutación entre la vista y Monaco, una lectura binaria con
cero y bytes no UTF-8, la recarga del renderer y la liberación del documento.
También se reabrió el editor empaquetado con ambas pestañas y se probaron
Ctrl+W y Ctrl+S con el foco dentro de la vista en Linux.

## M8.5 · Serializadores de cuadernos

Forge reconoce `contributes.notebooks`, activa `onNotebook:tipo` y ofrece
`workspace.registerNotebookSerializer`. Una extensión puede abrir su archivo
local con `openNotebookDocument`, mostrarlo con `showNotebookDocument` y
guardar mediante `NotebookDocument.save`. Mover una celda conserva la
identidad del documento de texto. La serialización respeta las opciones de
salidas y metadatos transitorios.

La ventana recibe las celdas y un identificador de sesión. El proceso
principal conserva los bytes originales y vuelve a validar los permisos y el
destino antes de guardar. Las escrituras se ordenan por documento. Un cambio
externo produce un conflicto, incluso si aparece después de aceptar una
sobrescritura previa. Al reiniciar el host se recuperan las celdas confirmadas
en memoria. Al reiniciar la aplicación solo se recuperan referencias a archivos
si el llavero del sistema está disponible.

Se admiten 16 archivos locales de confianza de hasta 8 MiB, 2 000 celdas por
archivo, cuatro millones de caracteres de texto y hasta 6 MiB de salidas en
base64. Cada operación del serializador tiene un plazo de 12 segundos.
`tests/extensions/notebooks.test.cjs` prueba el circuito de lectura y escritura
con un archivo binario, una recarga inválida, cambios de confianza, conflictos,
la identidad de los documentos, el reinicio y el aislamiento entre ventanas.

## M8.6 · Editor de celdas

En el Explorador, un archivo compatible abre el cuaderno predeterminado.
**Abrir con…** permite elegir otro editor y protege los cambios de la
pestaña anterior. La cabecera indica el tipo de cuaderno, la cantidad de
celdas y el estado del guardado. Se puede agregar código o Markdown, mover y
plegar celdas, retirarlas y recuperar la última eliminación. Se muestra el
texto fuente del Markdown. Las salidas incorporadas admiten texto, JSON,
errores y algunas imágenes rasterizadas. El HTML se trata como texto.

Ctrl+S, Guardar todo y el guardado automático utilizan el serializador.
Las celdas no pasan por el guardado de documentos de texto, el formateador,
los reemplazos del asistente ni la sincronización de Monaco. Una respuesta
atrasada del host conserva los cambios más recientes del usuario.

`tests/smoke/notebooks.cjs` comprueba la edición, el reinicio, los eventos de
selección, la recarga del archivo tras un conflicto y la recuperación de dos
pestañas. También se verificó la reapertura completa del proceso empaquetado
con un llavero temporal en Linux.

## M8.7 · Ejecución de celdas

`notebooks.createNotebookController` registra un controlador, su etiqueta,
lenguajes y preferencia por documento. Puede pertenecer a otra extensión
que se active con `onNotebook:tipo`. La lista muestra al publicador. La
elección se conserva durante la sesión del documento. **Ctrl+Enter** ejecuta
la celda activa. **Ejecutar todo** se limita a las celdas de código compatibles.
Abrir, recuperar y seleccionar un controlador no inician ejecuciones.

Una solicitud habilita `createNotebookCellExecution` para las celdas indicadas
y un solo controlador. Admite inicio, orden, tiempo, estado, reemplazo de
salidas y anexado de elementos. Las salidas se agrupan en intervalos de
32 ms y se validan antes de modificar el documento. Las opciones transitorias
determinan si un resultado produce cambios sin guardar. Hay una ejecución
por cuaderno, con cinco minutos de plazo. La edición y el guardado esperan
a que termine. **Detener ejecución** llama a `interruptHandler`, cancela los
tokens y descarta resultados tardíos. Una extensión que ejecuta un proceso
externo es responsable de finalizarlo.

Se probaron éxito, error, interrupción, orden, salidas transitorias, selección
y disposición del controlador. El controlador de ensayo devuelve texto y
no evalúa el contenido del archivo. La compatibilidad con un controlador
específico, como Jupyter, requiere probar sus dependencias por separado.

## M8.8 · Visualización de resultados

`contributes.notebookRenderer` vincula un módulo ES con una o varias
representaciones MIME de la salida. **Ver con** ofrece los proveedores
compatibles e identifica al publicador. La selección es explícita. El módulo
exporta `activate(context)` y recibe `renderOutputItem(data, element, signal)`
en una página con origen propio, sandbox y el mismo bloqueo de navegación
y red de los paneles. Sus recursos locales se restringen al directorio de la
extensión. El HTML de la página es fijo y el proceso principal obtiene los
datos del resultado seleccionado.

El módulo recibe `data()`, `text()`, `json()`, `blob()` y metadatos. El estado
del contexto vive en la vista actual. Se admite mensajería JSON mediante
`notebooks.createRendererMessaging`, hasta 256 KiB por mensaje. Solo se
ofrece `requiresMessaging: always` con host disponible. Una vista sin
`main` puede funcionar por sí sola con `never` u `optional`. Quedan fuera
los módulos que heredan de otro renderizador y los scripts de un kernel.

Cada cuaderno muestra una vista interactiva a la vez. Se libera al cambiar
de pestaña, al cerrar, al volver a ejecutar y al sustituir esa salida. Si el
módulo no carga o falla al representar un resultado, se muestra la alternativa
incorporada. La prueba de escritorio carga el módulo y una importación relativa,
comprueba la comunicación en ambos sentidos y verifica la recuperación tras
un error de dibujo. Las pruebas unitarias cubren rutas fuera de la extensión,
mensajes de otra extensión, recorte de la vista y liberación del resultado.

### Pestañas, grupo del editor y scripts de paneles

- `window.tabGroups` conserva el orden y la identidad de texto, diffs,
  imágenes, editores personalizados, notebooks y paneles. Cambiar de título
  o de estado de guardado notifica un cambio. Los datos de celdas, el HTML
  y los permisos de recursos se quedan fuera de los eventos. Con un panel
  seleccionado no se inventa un editor de texto activo.
- El área del editor puede bloquearse para que al abrir un documento nuevo
  desde una extensión se conserve lo que muestran ambos grupos. Se puede desbloquear desde el
  editor. La lista de acciones admitidas está en `domain/editor-commands.ts`.
  Requieren confianza, propietario activo y una solicitud de la misma
  ventana. Los argumentos de la extensión no viajan al renderer.
- Un panel que habilite scripts puede declarar un nonce propio en la CSP
  al principio de la cabecera, con origen de ese panel y política restrictiva.
  Forge conserva su CSP y la del autor sigue vigente. Etiquetas de script,
  contenido del cuerpo y comentarios no conceden permiso.
- Cubierto en las pruebas de sincronización, runtime, CSP y en
  `tests/smoke/webviews.cjs` con dos ventanas. El cierre programático del
  grupo se rechaza si contiene paneles.

### Columnas del editor

Con el [editor dividido](./workbench-design.md#editor-dividido), las
extensiones ven dos grupos en `window.tabGroups`. Una pestaña conserva su
identidad al pasar de uno a otro, y `close` retira solo la vista de la columna
indicada cuando el archivo está en ambas.

`showTextDocument`, `createWebviewPanel` y `WebviewPanel.reveal` respetan
`viewColumn`: `One` y `Two` eligen grupo, `Beside` usa el otro y lo crea si
hace falta, y las columnas superiores a la segunda equivalen a ella. Con
`preserveFocus` cambia lo que muestra el grupo de destino sin mover el teclado.
`WebviewPanel.viewColumn` y `active` siguen el grupo del panel, también cuando
otra pestaña lo tapa.

Las extensiones pueden ejecutar `workbench.action.splitEditor`,
`splitEditorRight`, `splitEditorDown`, `joinAllGroups` y
`focusSecondEditorGroup`. Los editores de cuadernos siguen informando de la
columna 1 y solo el último enfocado figura en `visibleNotebookEditors`.

La prueba de escritorio `split-editor.cjs` recorre ambos grupos desde la
interfaz y desde una extensión.
