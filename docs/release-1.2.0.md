# Forge Code 1.2.0

Publicada el 1 de enero de 2027 para Linux x86-64. Reúne todo lo
incorporado desde la 1.0.0, porque las versiones 1.1.0 y 1.1.1 no se publicaron.

## Novedades desde la 1.1.1

- **Editor dividido.** Dos archivos a la vez, o dos partes del mismo, uno al
  lado del otro o uno debajo del otro. Se divide con **Ctrl+\\**, con **Abrir
  al lado** en el Explorador o desde el menú de una pestaña.
  [Cómo funciona](./workbench-design.md#editor-dividido).
- **Configuraciones compuestas.** El selector de **Ejecutar** incluye los
  `compounds` de `.vscode/launch.json`, que inician varias sesiones a la vez.
- **Sesiones hijas de depuración.** Un depurador puede abrir otras sesiones
  desde la suya. [Detalles](./extensions-phase7-progress.md).
- Varias sesiones de depuración simultáneas y puntos de interrupción que se
  conservan por carpeta.
- Nuevo diseño e icono.
- Al volver a una pestaña se recuperan el cursor y el desplazamiento.

## Desde la 1.0.0

- **Edición.** Sugerencias de TypeScript y JavaScript con importaciones
  automáticas, navegación, renombrado, símbolos del proyecto y formato. Monaco
  y TypeScript vienen incluidos y funcionan sin red.
- **Guardado.** Autoguardado por pestaña, aviso de cambios pendientes al cerrar
  y detección de conflictos con el disco.
- **Ejecutar.** Tareas del proyecto y de extensiones, pruebas con cobertura,
  depuración y panel de problemas.
- **Extensiones.** Vistas en árbol, paneles web, editores personalizados,
  cuadernos, control de versiones, terminales, temas e iconos.
- **Tienda.** Versiones compatibles de Open VSX con verificación de firma y
  SHA-256, actualizaciones configurables y reversión.
- **SSH.** Extensiones en el servidor con permiso por versión y sesión.
- **Recuperación.** Modo seguro, historial de fallos y consumo por extensión.
- **Perfiles** separados y procesos de extensiones independientes por ventana.
- **Chat.** Las propuestas se revisan antes de escribir en un archivo.

## Límites conocidos

- La API de extensiones de VS Code sigue siendo parcial. La
  [matriz de compatibilidad](./extensions-compatibility.md) indica qué funciona.
- El editor se divide en dos grupos como máximo y la división no se conserva
  al cerrar Forge.
- Las sesiones hijas se probaron con adaptadores de ensayo, no con un
  depurador público.
- Solo hay paquete para Linux x86-64.

## Verificación

921 contratos y 24 pruebas de escritorio aprobados sobre el mismo código.
[Resultados por área](./extensions-test-results.md).
