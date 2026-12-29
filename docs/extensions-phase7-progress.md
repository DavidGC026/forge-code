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
