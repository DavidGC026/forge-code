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
