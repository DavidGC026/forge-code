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
