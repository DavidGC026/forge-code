# Herramientas de ejecución

## 7.0 — Sesiones de terminal

`electron/terminal` separa los procesos locales y SSH, la gestión de
sesiones y los canales de Electron. Una sesión pertenece a la ventana
que la creó. Cambiar el foco no redirige su entrada ni su salida.
Destruir la ventana libera sus procesos. Cambiar de panel conserva la
sesión y el historial en el gestor de la interfaz.

El proceso principal espera la confirmación de los suscriptores antes
de entregar la salida y el código final. Conserva hasta 1 048 576 caracteres
durante ese arranque y espera hasta 15 segundos. Después, el historial de
la interfaz retiene hasta dos millones de caracteres por sesión. Cuando
el módulo PTY no está disponible se usan tuberías y se espera el cierre
de las salidas antes de informar la finalización.

En Linux se abrieron dos ventanas del editor empaquetado. Se ejecutó
un proceso por ventana y se pospuso la suscripción hasta que terminaron.
Cada ventana recuperó sus propias líneas y su código de cierre, 7 y 9.
Otra terminal interactiva conservó su salida al ocultarla y mostrarla
y presentó el código 5 al salir.

## 7.1 — Terminales de extensiones

`window.createTerminal` admite el nombre, el ejecutable y argumentos,
un objeto de opciones con directorio y entorno, o una pseudoterminal.
La extensión puede enviar texto, mostrar, ocultar, consultar el proceso
y el estado de salida, observar aperturas, actividad y cierres y desechar
sus propias terminales. La pseudoterminal puede escribir, responder a la
entrada, cambiar el nombre, recibir las dimensiones y finalizar con código.

La API de cada extensión ve solo sus terminales. El panel identifica las
sesiones de extensión y muestra quién recibe la entrada en una
pseudoterminal. Forge no envía sus comandos normales ni los cambios de
directorio a esas sesiones. El host y el proceso principal exigen confianza.
Se valida el directorio con las reglas de `workspace.fs`. El host local
no inicia estas sesiones en carpetas SSH. Al cambiar de generación se
retiran los procesos y sus transcripciones. Se admiten hasta 24 terminales
activas por extensión y 96 en total. No se implementaron divisiones,
terminales dentro del editor ni perfiles de shell de extensiones.

En Linux se probó el VSIX `terminal`. El proceso breve mostró una variable
de entorno de ensayo y el código 6. La consola interactiva respondió al
texto enviado y la pseudoterminal recibió el tamaño y el teclado, cambió
de nombre y terminó con código 4. Al revocar la confianza se retiraron las
tres pestañas. El VSIX admite activarse en modo restringido y aun así se
rechazaron sus dos comandos de creación al invocarlos por identificador.

## 7.2 — Tareas de extensiones

El panel **Ejecutar** activa los proveedores declarados en `taskDefinitions`
o con `onTaskType`. Cada fila muestra la fuente y el grupo. Se puede
actualizar la lista, iniciar o detener una tarea y consultar hasta 24
resultados recientes y 24 ejecuciones en curso. Las claves de la lista
caducan al actualizarla. Al reiniciar el host se descartan las ejecuciones
y su historial.

La extensión puede registrar un proveedor, consultar sus propias tareas
con `fetchTasks`, resolver las que aún no tienen ejecución e iniciar tareas
directamente. `taskExecutions` y los eventos de inicio y fin también se
limitan a la extensión propietaria. El ejecutable, sus argumentos y el
entorno permanecen en el host y en el proceso principal. En modo restringido
se bloquea la ejecución por identificador y desde la interfaz.

Se admiten `ProcessExecution`, `ShellExecution` y `CustomExecution` con
pseudoterminal. Se sustituyen las variables de carpeta y nombre de carpeta.
Cada ejecución dispone de su propia terminal. El incremento 7.8 añade las
tareas de proyecto. Las reglas de comillas personalizadas y la reutilización
de paneles siguen pendientes.

En Linux, el VSIX `tasks` verificó una lista cargada bajo demanda, argumentos
literales y con espacios, un intérprete con entorno propio, código 4 en una
tarea virtual, detención de un proceso largo y bloqueo tras revocar la
confianza. Al concederla de nuevo la tarea volvió a ejecutarse.

## 7.3 — Mensajes de las tareas en Problemas

Al finalizar el proceso o la pseudoterminal, Forge analiza los primeros
1 048 576 caracteres de salida. Admite los formatos de texto de
`$tsc`, `$gcc`, `$msCompile`, `$eslint-compact` y `$eslint-stylish`,
además de patrones de una o varias líneas y referencias a patrones y
bases de la propia extensión. El análisis de `$tsc-watch` se hace al
finalizar. La detección continua de ciclos de compilación queda pendiente.

Un hilo separado interpreta las expresiones con un límite de 1,8 segundos,
25 000 líneas y 1 000 avisos en 128 archivos por ejecución. Hay dos hilos
simultáneos como máximo. Solo se pueden abrir archivos existentes dentro de
la carpeta de trabajo, tras comprobar la ruta real. Se conservan las
últimas 24 colecciones. Repetir la misma tarea sustituye sus avisos.
Detenerla o reiniciar el host descarta los resultados pendientes.

El VSIX `tasks` emite un aviso con color y otro fuera del proyecto.
En la prueba de Linux se mostró uno. El contador de la tarea abrió
**Problemas** y el aviso seleccionó las cuatro primeras letras de la
tercera línea de `tareas.txt`. Al repetir la tarea sin errores se
retiraron el subrayado y el aviso.

## 7.4 — Pruebas de extensiones

En **Ejecutar**, la sección **Pruebas** aparece al registrar un controlador.
Admite colecciones anidadas, carga al expandir, actualización, perfiles
con etiquetas y configuración, ejecución de todos los casos o una rama,
cancelación y limpieza de resultados. El panel muestra el estado y duración,
los mensajes de fallo, los valores esperado y recibido y la salida reciente.
Al elegir un caso se revisa el acceso al archivo de la ubicación del fallo
o del propio caso antes de abrir el rango.

Se admiten `tests.createTestController`, `TestRunRequest`, `TestTag`,
`TestMessage.diff`, eventos de cancelación y los métodos de resultado
de `TestRun`. Se muestran hasta 1 500 nodos por controlador, ocho mensajes
por prueba y 65 536 caracteres de salida por controlador. Los resultados
pertenecen a la sesión. No se almacenan al cerrar. Los perfiles de depuración
o cobertura pueden ejecutar el manejador de la extensión. El incremento
7.11 añade el seguimiento de cambios.

El VSIX `testing` se probó en Linux junto con `tasks`. Descubrió dos casos
al expandir, mostró un éxito y un fallo con comparación, abrió la tercera
línea del archivo, repitió el caso seleccionado y canceló un perfil lento.
Tras revocar la confianza desapareció el controlador y la ejecución por
comando directo fue rechazada.

## 7.5 — Transporte y sesiones DAP

El gestor de [Debug Adapter Protocol](https://microsoft.github.io/debug-adapter-protocol/overview)
acepta adaptadores en memoria, procesos con entrada y salida estándar,
servidores de bucle local y sockets locales. Cada petición tiene un
identificador y un tiempo de espera. Las peticiones inversas reciben una
respuesta negativa. La configuración puede terminar antes de que el
adaptador confirme el lanzamiento.

El VSIX de ensayo utiliza un programa simulado de tres líneas. Se probó
el adaptador en memoria y como proceso Node con el mismo contrato.
El cliente configura puntos por archivo y función, recibe una pausa,
consulta hilos, pila, ámbitos y variables, evalúa una expresión, avanza,
continúa, pausa, reinicia y cierra. Al finalizar una sesión iniciada con
`attach`, Forge pide desconectarse sin terminar el programa adjunto.

Las pruebas incluyen caracteres UTF-8 divididos entre lecturas, varias
respuestas consecutivas, la retirada del último punto de un archivo y un
evento de pausa anterior a la confirmación del paso. Una inspección
en curso se descarta al desconectar. La respuesta a `terminate` puede
llegar antes del evento final. Se repitió la batería DAP 20 veces.

## 7.6 — Configuración y API de depuración

Las extensiones locales con `main` pueden declarar `debuggers` y activarse
al consultar las configuraciones de depuración. Forge lee el archivo JSONC
`.vscode/launch.json` de la carpeta de confianza, las opciones del proveedor
y las iniciales del manifiesto. Entre dos configuraciones del mismo tipo y
nombre prevalece la del proyecto. El selector recibe el nombre y el origen.
Las variables de carpeta y archivo se resuelven en el host.

Se admiten varias sesiones simultáneas, descritas en el incremento 7.13.
Los observadores, las configuraciones,
los puntos de la API y los eventos de sesión se limitan a la extensión
propietaria. La API permite registrar proveedores, fábricas y observadores,
iniciar y detener una sesión, enviar peticiones propias, seguir los eventos
y escribir en la consola. El proceso principal también comprueba la
confianza y la ubicación de cada archivo que se pretende abrir.
No se ejecutan sustituciones interactivas. Las tareas de inicio y cierre se
detallan en el incremento 7.10, y las configuraciones compuestas en el 7.14.

En la aplicación empaquetada de Linux el VSIX `debug` inició ambas
variantes del adaptador. Las dos se detuvieron en el punto de la línea 2,
avanzaron a la 3, consultaron una variable anidada y evaluaron una expresión.
Se confirmó el cierre y el bloqueo del comando directo en modo restringido.

## 7.7 — Controles de depuración

En una carpeta local de confianza abre **Ejecutar** y elige una
configuración del proyecto, de un proveedor o de la extensión. El margen
de Monaco permite cambiar los puntos de interrupción por archivo. La
flecha dorada indica dónde se detuvo el programa. Al seleccionar un
marco se abre el archivo con el cursor en la columna indicada.

| Tecla | Acción |
| --- | --- |
| F9 | Añadir o quitar un punto en la línea actual |
| F5 | Iniciar la configuración seleccionada o continuar |
| F10 | Avanzar una línea |
| F11 | Entrar en la función |
| Mayús+F11 | Salir de la función |
| Mayús+F5 | Detener la sesión |

El panel muestra los hilos, la pila y los ámbitos con variables
desplegables. **Consola de depuración** muestra hasta 131 072 caracteres
recientes y permite evaluar expresiones en pausa. Las flechas recorren las
últimas 100 consultas de la sesión mientras esté montada la consola.
El adaptador interpreta las expresiones y puede ejecutar código.

Se probaron en Linux los atajos y el margen del editor, los botones de
pausa, reinicio y cierre, un hilo auxiliar, la segunda posición de la pila,
una variable anidada, el historial de consola y ambos adaptadores de ensayo.
Los puntos marcados con F9 o en el margen se guardan por perfil y carpeta
local de confianza en `debug-breakpoints.json`. Solo se guardan rutas
relativas y números de línea, con un identificador de carpeta. Se conservan
hasta 256 puntos por carpeta y las 64 carpetas más recientes dentro del
presupuesto de almacenamiento. Las ventanas del mismo perfil se actualizan
entre sí. Al restaurarlos se comprueba que los archivos sigan dentro de la
carpeta y se espera la verificación del adaptador. Al revocar la confianza
se ocultan hasta recuperarla. No se reajusta su línea al editar el archivo.
Los puntos programáticos pertenecen a la extensión que los registró.

## 7.8 — Tareas del proyecto

En una carpeta local de confianza, **Ejecutar → Tareas** lee
`.vscode/tasks.json` aunque no haya extensiones instaladas. Si existe
`.forge/tasks.json`, tiene prioridad como archivo completo. Si el elegido
es inválido se muestra un aviso. El botón **Actualizar tareas** vuelve a
leerlo e invalida las claves anteriores. La aplicación nunca inicia tareas
por abrir una carpeta, incluso si el archivo declara `runOn: folderOpen`.
El modo seguro y la revocación de confianza impiden iniciar tareas.

Se admite el formato 2.0.0 en JSONC con `process`, `shell`, etiquetas,
grupos, opciones por sistema, entorno, directorio de trabajo, presentación
básica y nombres de analizadores de problemas. Los argumentos admiten
variables de carpeta y archivo activo. En comandos de intérprete, coloca
las rutas variables en `args` para que cada valor se cite por separado.
Los comandos sin argumentos ni sustituciones se pasan al intérprete tal
cual. Una tarea puede ejecutar código local con los permisos del usuario.

`dependsOn` acepta una etiqueta o varias. Por defecto las tareas previas
se inician en paralelo. Con `dependsOrder: "sequence"` se espera el éxito
de cada paso. Un grupo sin comando también puede reunir varias tareas.
Se rechazan los ciclos antes de iniciar procesos y cada dependencia común
se ejecuta una vez por plan. Cancelar un paso detiene el conjunto.
Los comandos y variables de entorno no se envían al panel.

El archivo admite hasta 1 MiB y 256 tareas. Los planes se limitan a
64 tareas y 16 niveles con 24 ejecuciones simultáneas, incluidos los
grupos. Las tareas de fondo, las entradas interactivas y los analizadores
en línea quedan fuera. Una clave de grupo no resuelve nombres repetidos.

En Linux, `tests/smoke/project-tasks.cjs` verifica un perfil sin
extensiones, el rechazo de ciclos, el orden de dos comandos, un aviso
de GCC, la cancelación y la revocación de permisos. La suite contractual
incluye rutas con comillas y espacios, carpetas enlazadas y cambios de
proyecto durante una ejecución.

## 7.9 — Tipos de tarea de extensiones en el proyecto

Una entrada con `label`, un `type` propio de la extensión y las propiedades
obligatorias de `taskDefinitions` se envía a su proveedor registrado.
La lista de la interfaz conserva solo la etiqueta. Al ejecutar, la
extensión recibe un objeto `Task` con carpeta y definición y puede
completarlo en `resolveTask`. Si falta el proveedor, varios registran el
mismo tipo o la definición cambia de identidad, la ejecución se rechaza.
Se admiten los tres tipos de ejecución de la API en primer plano.
La extensión sigue recibiendo los eventos de su ejecución. La tarea de
proyecto mantiene una sola fila con el resultado y la opción de detenerla.

`fetchTasks` combina las ofertas del proveedor con las configuraciones
de sus tipos que no necesitan coordinar otras tareas. Se excluyen las
definiciones de otros proveedores y los comandos nativos del proyecto.
La cancelación mientras se resuelve una tarea impide iniciar después
la terminal. El ensayo de escritorio `execution.cjs` comprueba la lista,
la definición recibida por el VSIX y el historial sin duplicados.

## 7.10 — Tareas antes y después de depurar

Una configuración de depuración puede indicar `preLaunchTask` y
`postDebugTask` por etiqueta del proyecto. El valor `${defaultBuildTask}`
elige la única tarea de grupo `build` con `isDefault: true`. En cada paso
se vuelve a leer el archivo de tareas de la carpeta local de confianza.
También se admiten las dependencias y los tipos resueltos por proveedores.

La tarea previa debe terminar con éxito antes de iniciar el adaptador.
La tarea posterior se solicita una sola vez tras terminar una sesión que
sí se inició. El cierre del host y el cambio de carpeta cancelan los
pasos activos. Durante la espera se ve la etiqueta en **Depurar** y se
puede cancelar con **Mayús+F5**. Hay un límite de dos minutos por paso,
incluidas sus dependencias. Un fallo señala la etiqueta en el panel.
Los resultados y las salidas permanecen en **Tareas** y **Terminal**.

La prueba `tests/smoke/debug-tasks.cjs` inicia desde F5 una compilación
que devuelve 7 y cancela una tarea de espera. En ambos casos el adaptador
queda sin iniciar. En el tercer intento una tarea de extensión precede
a la compilación predeterminada. El ensayo comprueba el marcador escrito
por la compilación y el que añade la tarea final después de la sesión.

## 7.11 — Ejecución continua de pruebas

Los perfiles que declaran `supportsContinuousRun` muestran **Ejecutar de
forma continua** en la cabecera y en los casos y grupos que admiten.
La extensión recibe `TestRunRequest.continuous` y decide qué cambios
observar. El token de cancelación permanece activo entre ejecuciones,
incluso si el manejador solo registra un observador y retorna de inmediato.
El panel identifica el seguimiento activo y conserva el perfil al cambiar
de vista. **Detener pruebas**, retirar el perfil, quitarle la capacidad o
cerrar el controlador cancelan el seguimiento y rechazan nuevas ejecuciones
con la solicitud retirada.

El ensayo de escritorio edita un documento con un caso seleccionado,
comprueba la repetición de ese caso, detiene el perfil y deshace la edición
sin que se cree otra ejecución.

## 7.12 — Cobertura de pruebas

En **Ejecutar → Pruebas** elige un perfil que publique cobertura y pulsa
el botón de ejecución. Cada archivo muestra el porcentaje de instrucciones
cubiertas y, si el proveedor los aporta, los recuentos de ramas y
declaraciones. Los totales se suman por instrucciones y se redondean al
entero más próximo. Se reserva el 100 % para una cobertura completa.
Los archivos sin instrucciones se identifican con un guion.

Seleccionar un archivo pide los detalles a la extensión. Forge comprueba
la ruta real dentro de la carpeta antes de abrirla. La primera ubicación
pendiente recibe el foco. Monaco colorea la línea de inicio en verde
cuando se cubrieron todas sus ubicaciones, en oro si faltan algunas y en
carmín si faltan todas. El texto al pasar el cursor indica la proporción.
El botón de cierre quita las marcas. También desaparecen al editar,
limpiar los resultados, retirar el perfil o salir de la vista.

Es un subconjunto adicional de la
[API de cobertura estabilizada en VS Code 1.88](https://code.visualstudio.com/updates/v1_88#_test-coverage-api).
El objetivo anunciado y el filtro de `engines.vscode` siguen en 1.85.
El [proveedor de pruebas](https://code.visualstudio.com/api/extension-guides/testing)
puede usar `TestCoverageCount`, `FileCoverage.fromDetails`, los tipos
de ubicación y `TestRun.addCoverage`. Se conservan los objetos originales
para `loadDetailedCoverage` y se libera el resultado con `onDidDispose`.
Quedan fuera la cobertura por caso y la persistencia al reiniciar.

Por controlador se conservan hasta 32 resultados y 256 archivos. Cada
consulta acepta hasta 2 048 ubicaciones y espera 12 segundos. La interfaz
avisa del recorte. La prueba de escritorio `coverage.cjs` comprueba
totales, carga diferida, foco, las tres clases de marcas y su retirada.

## 7.13 — Varias sesiones de depuración

Con una sesión abierta, **Iniciar otra sesión** ejecuta la configuración
elegida sin cerrar la anterior. Hay un límite de ocho sesiones por ventana,
incluidas las que esperan su tarea previa. A partir de la segunda aparece el
selector **Sesión activa** con el nombre, un número y el estado de cada una.

Los controles, los atajos, la pila, las variables y la posición en el editor
corresponden a la sesión activa. Cada sesión conserva su salida, y la consola
mantiene la consulta sin enviar y el historial al cambiar de sesión mientras
esté montada. Los puntos de interrupción se comunican a todas y su
verificación se muestra para la sesión activa. Al terminar la activa se
selecciona la más reciente de las restantes. **F5** continúa la sesión
activa si está en pausa y solo inicia una configuración cuando no hay ninguna.

`debug.activeDebugSession` y `onDidChangeActiveDebugSession` siguen la
selección de la ventana dentro de las sesiones de cada extensión.
`debug.stopDebugging()` sin argumentos cierra las sesiones propias y cancela
las que se están preparando. Mientras se ejecuta la tarea previa o posterior
de una configuración no se admite otra sesión con el mismo nombre y tipo.

La prueba `tests/smoke/debug-sessions.cjs` mantiene en paralelo el adaptador
en memoria y el proceso Node, alterna entre ambos y cierra cada uno.

## 7.14 — Sesiones hijas y configuraciones compuestas

### Sesiones hijas

Un depurador puede abrir otra sesión desde la suya, como hace uno de
JavaScript con cada proceso o página. Se admiten las dos vías: la petición
inversa `startDebugging` del protocolo DAP y el tercer argumento de
`debug.startDebugging`, con una sesión o con opciones (`parentSession`,
`noDebug`, `consoleMode` y `lifecycleManagedByParent`). `DebugSession.parentSession`
devuelve la sesión de origen. El resto de las peticiones inversas se rechaza.

- Una sesión hija pertenece a la extensión de su padre. Las que pide el
  adaptador usan el tipo del padre y no ejecutan `preLaunchTask` ni
  `postDebugTask`.
- Detener una sesión cierra también sus descendientes. Con
  `lifecycleManagedByParent`, detener o reiniciar la hija actúa sobre el padre.
- Si el padre termina por sí mismo, las hijas continúan, salvo las que
  declararon `lifecycleManagedByParent`. Una petición que llega cuando el
  padre ya se está cerrando devuelve `false`.
- Con `DebugConsoleMode.MergeWithParent` ambas comparten la consola. Si el
  padre termina antes, la hija conserva una copia de la salida.

### Configuraciones compuestas

Los conjuntos de `compounds` en `.vscode/launch.json` aparecen en el selector
con el origen **Conjunto**. Pueden reunir configuraciones de varias
extensiones. Todos los miembros se buscan antes de empezar: si falta uno, el
error lo nombra y no se inicia ninguno. `preLaunchTask` se ejecuta una sola
vez, antes de las sesiones, y **Mayús+F5** o **Cancelar el inicio** la detienen.
Con `stopAll`, detener un miembro cierra el conjunto y sus sesiones hijas.

Se leen hasta 32 conjuntos de un máximo de ocho miembros y hace falta sitio
para todos dentro del límite de ocho sesiones. Una extensión no puede iniciar
un conjunto por su nombre, y un conjunto no puede contener otro.

### En la interfaz

El selector **Sesión activa** ordena las hijas debajo de su padre con «↳».
Una hija no quita la selección a una sesión en pausa ni a otra sin relación
con ella. Dentro del mismo árbol o conjunto, la que se detiene toma los
controles si la activa no está en pausa.

Lo cubren `tests/extensions/debug-compounds.test.cjs` y la prueba de
escritorio `debug-compounds.cjs`, con un adaptador como proceso y otro dentro
de la extensión. No se ha probado con un depurador público.

## Verificación del ejecutable de Linux

Después de `pnpm package`, ejecuta `pnpm test:desktop` con Node 22.12
o posterior y una sesión gráfica. La prueba usa
`release/linux-unpacked/forge-code`. Para otro ejecutable se puede pasar
la ruta a `node tests/smoke/execution.cjs`.

El ensayo crea un proyecto temporal y tres VSIX con las fuentes del
repositorio. El instalador trabaja en un perfil nuevo. El editor se abre
en una ventana real con los nombres externos bloqueados en Chromium
y un puerto de inspección en la interfaz local. El ensayo recorre
depuración, resultados y problemas y retira la confianza antes de
repetir los comandos directos. Al finalizar cierra la ventana y elimina
el perfil. Se verificaron tres ejecuciones consecutivas con Xvfb.
