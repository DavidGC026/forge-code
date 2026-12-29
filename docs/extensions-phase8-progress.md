# Vistas y editores de extensiones

## 8.1 — Paneles web

`window.createWebviewPanel` abre una pestaña en el grupo único de Forge.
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
