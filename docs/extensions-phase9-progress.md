# Entornos de ejecución para extensiones

## M9.1 · Selección de entorno

El inventario y el índice de activación consultan `placeExtension`. La ficha
muestra el entorno, la entrada elegida y la razón de esa decisión. El estado
medido de activación y los errores aparecen por separado. El modo seguro,
la deshabilitación y la confianza del proyecto se aplican antes de elegir
dónde ejecutar código.

- En una carpeta local se prefiere `main` si existe. Una entrada `browser`
  necesita un Web Worker disponible.
- En SSH se respeta el orden de `extensionKind`. La opción `ui` permite
  ejecutar Node junto al editor. `workspace` necesita autorización remota
  para el proyecto. Si falta, solo se consideran las demás ubicaciones
  compatibles. El equipo local nunca se elige implícitamente para ejecutar
  una extensión de proyecto que exige Node junto a la carpeta SSH.
- `capabilities.virtualWorkspaces` se aplica a recursos de otros esquemas.
  SSH cuenta con su propio sistema de archivos. Elegir una ubicación no
  implica que Forge ya tenga proveedor para abrir cualquier esquema.
- Los comandos y lenguajes de una extensión de navegador generan eventos
  implícitos de activación.

`tests/extensions/host-placement.test.cjs` verifica entradas, preferencias,
rutas locales y virtuales, confianza, modo seguro y ausencia de autorización.
La política distingue los entornos disponibles de los que aún necesitan un
adaptador.

Referencias de diseño en [Extension Host](https://code.visualstudio.com/api/advanced-topics/extension-host),
[Web Extensions](https://code.visualstudio.com/api/extension-guides/web-extensions) y
[Virtual Workspaces](https://code.visualstudio.com/api/extension-guides/virtual-workspaces).

## M9.2 · Coordinador de procesos

`RoutedExtensionHost` separa los descriptores de Node local de los que
necesitan un proceso propio. Cada entorno separado comienza con la primera
activación y el estado actual del editor. Se comparten cambios de documentos,
configuración, tema y selección. Los comandos, solicitudes de proveedores
y eventos de interfaz llevan la identidad de la extensión. Al cambiar de
proyecto o generación se cierran los procesos anteriores.

El protocolo y el manejo de mensajes se comparten. Solo el adaptador decide
cómo arrancar el proceso, cómo cargar código y qué solicitudes admite. Las
pruebas de `routed-host.test.cjs` usan lanzadores simulados para comprobar
la separación de descriptores, la activación única, la propagación de cambios,
el rechazo de otra identidad y el cierre de un proceso aislado.

## M9.3 · Extensiones web

Forge carga la entrada `browser` desde un único archivo CommonJS `.js` o
`.cjs` de hasta 32 MiB. Se verifica la ruta real dentro del paquete. Cada
extensión tiene su propio Worker de Chromium, una sesión temporal y un
origen aleatorio. La página vacía, el arranque de Forge y el bundle son
los únicos recursos. Se bloquean las conexiones de red directas, descargas,
permisos del dispositivo, navegación y creación de otros Workers.

`require('vscode')` da acceso a la API compartida de documentos, comandos,
configuración, proveedores de lenguaje, árboles y otros controles. El
proceso principal valida las operaciones de archivos y los identificadores.
El estado global y por proyecto se limita a 1 MiB de JSON por ámbito. Si
dos comandos asíncronos coinciden, un diálogo solo extiende el plazo del
comando cuyo origen se puede determinar.

No hay módulos de Node, cargas por fragmentos, ESM, terminales, tareas,
depuradores ni creación de webviews desde el Worker. Un paquete con código
para Node puede usar esas API cuando se elige la entrada `main`.

- `scripts/build-web-host.mjs` empaqueta el runtime y rechaza importaciones
  de módulos nativos fuera de la lista de adaptadores.
- `tests/extensions/browser-host.test.cjs` verifica rutas, límites,
  propietarios, permisos, persistencia y concurrencia de solicitudes.
- `node tests/smoke/browser.cjs` instala dos VSIX en un perfil temporal del
  ejecutable Linux. Comprueba el Worker real, comandos de Node, ayuda al
  editar, archivos binarios, recuperación y revocación de confianza.

## M9.4 · Confianza en una carpeta SSH

**Extensiones → Confiar durante esta sesión** pide confirmar el equipo
y la ruta absoluta de la carpeta. Se puede cancelar o **Retirar confianza**
en cualquier momento. La decisión vive en memoria, solo para la dirección
exacta. Se descarta al cambiar de carpeta, entrar en modo seguro o cerrar
la aplicación. Los proyectos locales siguen usando sus propias decisiones
persistentes.

La confianza permite activar las extensiones locales y web compatibles.
Transferir una extensión para ejecutar Node en el servidor requiere una
autorización adicional por identificador, versión y paquete. El permiso se
invalida al actualizar, deshabilitar o quitar esa extensión.

El selector SSH admite `usuario@equipo`, direcciones IP y alias de la
configuración de OpenSSH. Para las conexiones no interactivas se exige una
clave de equipo conocida. Antes de resolver un recurso remoto solicitado por
una extensión se comprueba su equipo. Las rutas conservan su codificación
al hacer E/S y se muestran decodificadas en las pestañas y el Explorador.

Las pruebas de `remote-permissions.test.cjs` y `ssh-paths.test.cjs` cubren
direcciones, límites de confianza, selección de paquetes y caracteres
especiales. En Linux se comprobó con OpenSSH local, una ventana de Forge y
un perfil temporal la cancelación, la aceptación, la lectura y escritura de
bytes desde un Worker y la revocación del permiso.

## M9.5 · Transporte y proceso remoto

El lanzador usa OpenSSH sin terminal ni reenvío de agente. Requiere una
clave de servidor conocida y autenticación desatendida. En el destino se
necesitan una cuenta POSIX, `sh`, `head`, `wc`, `mktemp` y Node.js 18 o
posterior disponible en el PATH de la conexión. No instala dependencias
ni ejecuta scripts de instalación. Prepara un directorio privado temporal
y lo retira al finalizar el proceso. Una interrupción del propio sistema
remoto puede dejar restos temporales.

- Un archivo autónomo de Forge recibe una versión de la extensión bajo una
  ruta de trabajo temporal. La copia admite 10 000 entradas, 64 MiB en
  total y 16 MiB por archivo. Se rechazan enlaces y entradas especiales.
- El programa usa JSON con longitudes explícitas, límites de tamaño y
  control de flujo. La salida ordinaria de la extensión queda fuera del
  canal de mensajes. Al retirar permisos se interrumpe la copia en curso.
- El proceso se inicia con la carpeta física remota como directorio de
  trabajo. Las rutas de `file`, `workspace.fs`, `findFiles` y los observadores
  se resuelven en el servidor. El código de Node tiene los permisos del
  usuario SSH.
- `tests/extensions/ssh-host.test.cjs` usa un transporte local para las
  pruebas automáticas del servidor real. Se comprobó además el arranque,
  transferencia, comandos, lectura, escritura y limpieza con un servidor
  OpenSSH temporal en Linux.

## M9.6 · Ejecutar una extensión desde la interfaz

1. Conéctate al equipo SSH y elige la carpeta.
2. En **Extensiones**, pulsa **Confiar durante esta sesión** y comprueba el
   equipo y la ruta del aviso.
3. Elige **Permitir por SSH** en la extensión instalada. El aviso identifica
   la versión, el número de archivos y el tamaño que se transferirá. Si
   cancelas, Forge conserva la decisión anterior.
4. Ejecuta un comando o abre un documento de esa extensión. En la primera
   activación se verifica de nuevo la huella de los archivos, se copia la
   versión autorizada y se inicia Node en el servidor. **Retirar permiso SSH**
   detiene la ejecución de esa extensión. **Retirar confianza** revoca todos
   los permisos de la carpeta.

Forge traduce las rutas entre el equipo del usuario y el proceso remoto.
La sesión recibe los documentos y selecciones del proyecto, incluidos los
cambios sin guardar, y tres preferencias básicas de edición si existen
(`editor.tabSize`, `editor.insertSpaces`, `files.eol`). Los comandos reciben
sus argumentos. El estado JSON de esta extensión vive en un espacio local
separado por destino e identificador, con otro ámbito por carpeta. Los
archivos de `storageUri` y `globalStorageUri` del servidor son temporales.

La interfaz remota cubre proveedores de lenguaje, comandos, archivos,
edición, mensajes, salida, estado y árboles. El servidor no puede solicitar
al editor el portapapeles, el llavero, las cuentas, cambios de preferencias
locales, procesos, depuradores ni vistas web. Una extensión autorizada
puede usar las capacidades de Node en el equipo remoto. Hay que confiar en
su código y en la cuenta que recibe la copia.

En Linux se comprobó el flujo con dos extensiones en la misma ventana,
una en el servidor OpenSSH temporal y otra en un Worker. Ambas ofrecieron
ayuda sobre el mismo texto. La primera editó y guardó el documento y la
segunda recibió la nueva versión. Se comprobó la revocación, el reinicio y
el rechazo de un paquete modificado. `ssh-adapter.test.cjs` cubre el límite
entre las rutas, permisos, ajustes y documentos de ambos equipos.

## M9.7 · Interrupción de un proceso aislado

Al caer un Worker o un proceso SSH, Forge retira sus comandos, proveedores
de lenguaje, diagnósticos, marcas, árboles, diálogos y demás registros. Los
diagnósticos pendientes de autorización se descartan. Los demás procesos
conservan sus registros. Las tareas, terminales, depuradores y vistas web
solo se anuncian para el entorno de escritorio que las admite.

Si el proceso deja de responder tres veces seguidas, el supervisor cierra el
transporte aunque este no avise de su salida. La ficha registra la falla.
**Reiniciar Extension Host** permite otra activación. Los cuadernos abiertos
conservan en memoria las celdas confirmadas y quedan desconectados hasta
recuperar su serializador. El contenido sin guardar se pierde si termina
la aplicación.

En Linux, `tests/smoke/browser.cjs` cierra el Worker desde la propia extensión,
espera la detección, comprueba la retirada de comandos y ayuda de lenguaje,
ejecuta un comando de Node en paralelo y recupera el estado tras reiniciar.
Las pruebas de servicios cubren diagnósticos tardíos y celdas modificadas.

## M9.8 · Documentos virtuales de solo lectura

`workspace.registerTextDocumentContentProvider` permite que una extensión
Node local o de navegador ofrezca texto para un esquema propio. En una
carpeta de confianza, `openTextDocument` obtiene el documento y
`showTextDocument` abre una pestaña con su origen y el indicador **Solo
lectura**. `onDidChange` actualiza el contenido sin mover el foco.
Los proveedores se consultan en orden hasta obtener una cadena. Al retirar
el proveedor o la confianza se cancelan lecturas y se cierran sus pestañas.

El editor mantiene separado este contenido de los archivos locales y SSH.
No se guarda en el proyecto, se excluye del LSP nativo y de los comandos de
archivo, y se rechazan escrituras por `workspace.fs` o `applyEdit`. Se
reservan los esquemas del sistema y se limitan las cargas a 64 documentos
y 1 048 576 unidades de texto UTF-16 por documento, con 8 388 608 en total.
Las consultas deben conservar el mismo URI, incluidos consulta y fragmento.

La prueba `node tests/smoke/virtual.cjs` usa dos proveedores y un VSIX de estado. Un Worker ofrece
un informe, Node lo lee y el editor verifica cambios visibles y en segundo
plano, protección de escritura y cierre al cambiar de proveedor o confianza.
`tests/extensions/virtual-documents.test.cjs` comprueba además cancelación,
cuotas, concurrencia y selección de proveedores.

El alcance de este incremento es la [API de documentos virtuales](https://code.visualstudio.com/api/extension-guides/virtual-documents).
No monta carpetas virtuales como raíz del proyecto.

## M9.9 · Sistemas de archivos de extensiones

Una extensión de Node o de navegador puede registrar un
[`FileSystemProvider`](https://code.visualstudio.com/api/references/vscode-api#FileSystemProvider)
en un proyecto local de confianza. Forge considera los proveedores activos
y las declaraciones [`onFileSystem`](https://code.visualstudio.com/api/references/activation-events#onFileSystem).
La apertura de una carpeta activa a su propietario, comprueba su tipo y
listado, y solicita un observador recursivo. Cada raíz vive en memoria
durante la sesión y empieza en modo de solo lectura salvo petición expresa.

- La carpeta local sigue en la posición cero. Las raíces añadidas aparecen
  en `workspaceFolders`, `getWorkspaceFolder`, `asRelativePath` y
  `onDidChangeWorkspaceFolders`. Se respetan las extensiones que declaran
  `capabilities.virtualWorkspaces` incompatible al repartir estas raíces.
- `workspace.fs` admite consulta, listado, bytes, creación, copia, cambio
  de nombre y borrado. La extensión proveedora puede trabajar con su propio
  esquema antes del montaje. Al abrir carpetas, todas las llamadas de Forge
  quedan sujetas a las raíces elegidas. Cada movimiento requiere un mismo
  proveedor, autoridad y montaje en ambos extremos. Se rechazan enlaces,
  esquemas privilegiados, nombres ambiguos, raíces solapadas y cambios a
  recursos de solo lectura. El proveedor es responsable de sus propios
  efectos externos, incluidos los que realice fuera de la API de Forge.
- `findFiles` admite búsquedas por raíz y patrones comunes, con límites
  de 256 lecturas de directorio, 20 000 entradas y 10 000 resultados
  virtuales. `createFileSystemWatcher` recibe altas, cambios y bajas
  agrupados. Se admiten 16 raíces, 4096 entradas por directorio y 4 MiB
  por archivo. No se monta una raíz inicial virtual ni se ejecutan Git,
  terminal o tareas nativas sobre esos recursos.
- La escritura se ordena por proveedor y se vuelve a comprobar el contenido
  al guardar. Una desconexión invalida las operaciones en espera. La API del
  proveedor no garantiza una transacción frente a otros clientes externos.

`tests/extensions/virtual-files.test.cjs` cubre permisos, recursos no válidos,
revocación con operaciones en curso, conflictos, notificaciones y límites.
Los VSIX de prueba `memory-files` y `mount-reader` permiten comprobar el
intercambio de archivos entre un Worker y Node en la aplicación empaquetada.

## M9.10 · Carpetas virtuales en el explorador

El botón **Abrir carpeta virtual** aparece en el Explorador al detectar
un proveedor en un proyecto local de confianza. Se eligen extensión y
dirección, por ejemplo `memlab:/proyecto` con la extensión de prueba.
La escritura se solicita por carpeta y empieza desactivada. Con el permiso
adecuado se puede crear, renombrar y eliminar archivos y carpetas vacías.
El borrado pide confirmación porque el proveedor no ofrece papelera.

Monaco abre texto UTF-8 y conserva la dirección original. Los cambios
externos actualizan pestañas limpias en segundo plano. Si hay cambios
pendientes, al guardar se puede cargar la versión del proveedor o confirmar
el reemplazo de esa versión. También funcionan las ediciones sobre buffers
abiertos por `workspace.applyEdit` y el guardado por `TextDocument.save`.
Forge excluye los recursos virtuales del servidor nativo de lenguaje, Live
Server, historial de Git y contexto del editor comunicado a Claude.

La desconexión voluntaria requiere resolver primero los cambios pendientes.
Si desaparece una extensión o se retira la confianza, se cierran las pestañas
limpias y los borradores pasan a solo lectura en memoria. **Guardar copia
local** abre un diálogo del sistema y crea un archivo nuevo sin sobrescribir
uno existente. Una caída del editor entero aún puede perder los borradores
que están en memoria.

`node tests/smoke/mounts.cjs` comprueba el intercambio entre Node y un Worker,
la edición desde una extensión, los conflictos y la desconexión. También se
verificó en Linux la recuperación manual de una copia de texto en un archivo
con permisos 0600.

## M9.11 · Selección de extensiones y preferencias para SSH

En una carpeta SSH de confianza, **Extensiones → Selección SSH** permite
revisar las extensiones de proyecto que pueden ejecutarse en el servidor
y compartir de forma opcional tres valores de edición. Se admiten
`editor.tabSize` entre 1 y 32, `editor.insertSpaces` booleano y `files.eol`
automático, LF o CRLF. **Sin compartir** retira el valor del conjunto
enviado. Puedes elegir el tamaño de tabulación marcado como local.

- **Guardar selección** recuerda hasta 16 identificadores con versiones
  exactas y las preferencias elegidas. Dentro del perfil local se usa
  `extension-ssh-profiles.json`, con una clave derivada del destino y la
  carpeta. Se almacenan hasta 256 selecciones. Guardar y olvidar una
  selección no afectan a los permisos actuales.
- **Cargar selección guardada** prepara una propuesta. El panel avisa de
  versiones ausentes o deshabilitadas y las omite. Instalar una versión
  nueva exige volver a seleccionarla.
- **Aplicar a esta sesión** reemplaza los permisos de la carpeta. Cada
  versión requiere confirmación nativa tras revisar los archivos. Cancelar
  cualquiera de los avisos deja intacta la sesión anterior. Forge comprueba
  de nuevo la instalación y la sesión y actualiza los procesos una sola vez.
  Los paquetes se transfieren cuando se activan. La sesión utiliza los
  valores aplicados hasta volver a cambiarlos o terminar la conexión.
- Con cero extensiones, **Retirar permisos** conserva la carpeta abierta y
  detiene la ejecución de las extensiones remotas. **Retirar confianza** y
  cambiar de proyecto también descartan las preferencias de la sesión.

La selección no transfiere perfiles completos, listas de otras extensiones,
credenciales del equipo local ni archivos de configuración. La ejecución
individual sigue disponible desde la ficha. El código autorizado conserva
los permisos de la cuenta del servidor descritos en M9.6.

`tests/extensions/ssh-profile.test.cjs` cubre datos no válidos, aislamiento
por perfil, revocación, versiones y preferencias. En Linux se comprobó
con OpenSSH local la cancelación del segundo paquete, la recepción de las
preferencias, la revocación y el reinicio en modo restringido. La prueba
usó un perfil y una carpeta temporales.
