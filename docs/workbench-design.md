# Diseño del workbench de Forge Code

El workbench usa superficies negro vino, texto marfil, oro para lo que se puede pulsar o está seleccionado y carmín para la identidad. La identidad visible es **Forge Code**. El símbolo de tres barras tiene fuente vectorial en `electron/assets/forge-logo.svg` y una versión PNG de 512 px para Electron y el AppImage. Los colores, radios, tipografías y duraciones se definen en `tailwind.config.js`; las clases compartidas y el foco de teclado viven en `src/index.css`.

## Referencias

El diseño procede de otros dos proyectos del autor. Ambos comparten la paleta carbón, carmín, oro y crema, por lo que Forge toma la versión DVG de Disaylix y deja fuera su violeta original.

| Referencia | Qué es | Qué toma Forge |
| --- | --- | --- |
| Xiuhcóatl (`xiuhcoatl-dots`) | Escritorio Hyprland y Quickshell de DVG OS | Negro vino, oro `#FFD881`, carmín `#EE2347`, línea superior `#705033`, chips con borde oro, Fira Sans y Orbitron, el rombo, el dial circular y las transiciones cortas |
| Disaylix (`subsonic-player-ios`) | Reproductor de música | Botones en píldora con texto oscuro sobre oro `#E7C66A`, tarjetas redondeadas, rótulos en mayúsculas espaciadas, barras de ecualizador y la órbita del logotipo |

## Sistema visual

- **Oro** (`forge-accent`) indica acción, selección y foco. Un botón principal es oro sólido con tinta `forge-ink`; sobre él, el contorno de foco cambia a marfil para que se distinga. `forge-gold` es el tono apagado de iconos y rótulos.
- **Carmín** (`forge-ember`) queda para la marca, el filete de la pestaña activa, los puntos de interrupción y el botón de cerrar ventana. Nunca significa error.
- **Estados**: `forge-danger`, `forge-warning`, `forge-success` y `forge-info`. Los colores provienen de las luces de los temas de Xiuhcóatl.
- **Tintes**: `forge-wash` se usa translúcido en lugar del blanco puro para fondos al pasar el puntero y tarjetas. Solo es sólido en un botón principal con el puntero encima.
- **Radios**: 8 px en controles, 10–14 px en tarjetas y filas, 18 px en diálogos y píldora en botones y buscadores.
- **Tipografía**: Fira Sans para la interfaz. Orbitron solo aparece en el nombre del producto y en títulos breves. El código y el terminal conservan la fuente monoespaciada configurada.
- **Movimiento**: 110 ms en controles y 160 ms al abrir menús y diálogos. El emblema del inicio se asienta una vez y no deja animaciones activas. Con movimiento reducido no hay transiciones, retrasos ni animaciones.

Clases compartidas de `src/index.css`:

| Clase | Uso |
| --- | --- |
| `forge-primary-button`, `forge-secondary-button` | Acciones con texto |
| `forge-chip`, `forge-chip-active` | Herramientas, paneles inferiores y sesiones de terminal |
| `forge-option-active` | Fila elegida en paletas, selectores y menús |
| `forge-section-label` | Rótulo de sección con filete |
| `forge-search-field`, `forge-field` | Buscador simple y campo con icono o botones dentro; ambos muestran un solo contorno de foco |
| `forge-dialog`, `forge-kbd` | Superficie flotante y atajos |

Las cuatro fuentes están en `src/assets/fonts` y Vite las incluye en la aplicación, que no descarga recursos visuales. Fira Sans 4.301 y Orbitron se distribuyen sin modificar con la licencia SIL Open Font License 1.1; el texto de cada licencia acompaña a los archivos.

## Icono de la aplicación

`electron/assets/forge-logo.svg` es la fuente y `forge-logo.png` su exportación a 512 px. Comparte el marco achaflanado de latón, el resplandor vino y las esquinas carmín de los iconos DVG de Xiuhcóatl, para que Forge aparezca como parte de la misma familia que Disaylix. Las tres barras conservan las proporciones de la marca y se abren alrededor de la órbita para que se distingan en tamaños pequeños. El borde exterior oscuro separa el icono de los fondos claros.

Después de editar el SVG, exporta el PNG:

```bash
rsvg-convert -w 512 -h 512 electron/assets/forge-logo.svg -o electron/assets/forge-logo.png
```

## Inicio y navegación

`WelcomeScreen.tsx` presenta el nombre junto a `ForgeInstrument.tsx`: el dial de Xiuhcóatl alrededor de las tres barras de Forge, cruzadas por la órbita de Disaylix. Es decorativo, queda oculto para lectores de pantalla y desaparece cuando el editor mide menos de 760 px. La pantalla muestra acciones reales: abrir una carpeta, conectar por SSH, buscar archivos, abrir Git, terminal, chat, extensiones y preferencias. Con un workspace abierto lista hasta siete archivos del árbol disponible, excluyendo `.git` y `node_modules`. Se presentan como **archivos del proyecto**, porque el editor aún no mantiene un historial de archivos recientes. Una carpeta vacía tiene un mensaje específico.

El inicio no ejecuta comandos de desarrollo asumidos ni muestra métricas derivadas de un árbol parcialmente cargado. La distribución se adapta al ancho del editor mediante container queries, incluso con ambas barras laterales abiertas.

La barra superior mantiene los menús y controles de ventana. El buscador central abre la paleta de comandos y aparece solo cuando hay espacio suficiente. La barra de herramientas muestra texto en pantallas amplias e iconos con nombres accesibles en las más estrechas. La Ayuda usa un diálogo React con foco, cierre con Escape y retorno de foco, para evitar `window.alert()` en Electron.

## Editor y estados

- Las pestañas activas combinan superficie, texto claro y un filete de carmín a oro; los archivos sin guardar conservan su indicador.
- La navegación por pestañas admite flechas, Inicio y Fin. Cerrar/desanclar tienen nombres accesibles y aparecen al enfocar con teclado.
- La ruta del archivo permanece en una barra compacta con acciones de guardar, Live Server, terminal y comandos.
- El estado inferior muestra Git, errores y advertencias reales, Live Server y guardado automático; los detalles de codificación y sangría ceden espacio en ventanas estrechas.
- El contador de problemas abre directamente Problemas. Los detalles de cursor solo se muestran para documentos de texto.
- Todos los controles reciben un contorno de foco oro. Se respeta la preferencia de movimiento reducido.

## Editor dividido

El área del editor muestra uno o dos grupos de pestañas, uno al lado del otro o uno debajo del otro. El filete de carmín a oro señala el grupo con el foco; el otro conserva la superficie de su pestaña activa sin filete.

| Acción | Cómo |
| --- | --- |
| Dividir | **Ctrl+\\**, el botón al final de las pestañas, **Dividir a la derecha** o **Dividir hacia abajo** en el menú de una pestaña |
| Abrir un archivo en el otro grupo | **Abrir al lado** en el Explorador |
| Mover una pestaña | Arrastrarla al otro grupo o **Mover al otro editor** |
| Cambiar de grupo | **Ctrl+1** y **Ctrl+2**, o pulsar en él |
| Cambiar tamaño y disposición | El divisor, con el puntero o las flechas, y el botón de disposición |
| Volver a un editor | **Unir los editores**, o cerrar la última pestaña de un grupo |

- Los archivos nuevos se abren en el grupo con el foco. Abrir uno que ya está en el otro grupo lleva el foco allí en vez de duplicarlo.
- Un archivo visible en los dos grupos es el mismo documento: comparte texto, cambios pendientes e historial, y cada vista tiene su cursor y su desplazamiento. Cerrar una de las dos vistas no cierra el archivo ni pregunta por guardar.
- Las vistas web, los cuadernos y los editores personalizados tienen una sola superficie, así que se mueven en lugar de duplicarse.
- Cerrar otras, guardadas o todas desde el menú de una pestaña actúa sobre su grupo. **Close All Tabs** en la paleta cierra ambos.
- **Ctrl+\\** no actúa con el foco en la terminal, donde pertenece al shell.
- Al volver a una pestaña se recuperan el cursor y el desplazamiento.

El máximo son dos grupos. La división no se guarda al cerrar Forge, como tampoco las pestañas.

`openTabs` sigue siendo la única lista de documentos y `activeTabId` la pestaña activa del grupo con el foco. Muchos módulos escriben solo esas dos propiedades, así que `store/withGroups.ts` aplica `reconcileGroups` dentro de cada actualización y nadie llega a ver un grupo con un documento cerrado. Las reglas están en `store/utils/editorGroups.ts`, sin dependencias de React, y las acciones en `store/slices/groupsSlice.ts`.

## Organización y límites

`EditorArea.tsx` compone uno o dos grupos. `Editor/TabBar.tsx` contiene las pestañas, `Editor/EditorChrome.tsx` la ruta y las herramientas, `Editor/MonacoWrapper.tsx` aloja Monaco y sus vistas alternativas y `Editor/setupMonaco.ts` lo prepara. `Editor/useEditorSync.ts` conserva la sincronización documental de ambos grupos, `Editor/editorViews.ts` registra los editores en pantalla y `Editor/forgeTheme.ts` define el tema integrado. Cada módulo queda por debajo de 400 líneas.

La extracción mantiene los handlers, suscripciones, guardas de streaming, sincronización LSP/extensiones, selección de temas instalados, pestañas de diff y previsualización de imágenes. El tema integrado usa carmín para palabras clave, oro para cadenas, ámbar para números, azul para tipos, jade para expresiones regulares y violeta para funciones, todos con contraste mínimo de 4,5:1 sobre el editor. Las comparaciones de Git comparten este tema y ya no lo redefinen, por lo que conservan el color de la sintaxis. Los temas de color e iconos de extensiones siguen pasando por el registro existente y prevalecen sobre el integrado en el editor.

## Ventanas estrechas y redimensionamiento

`App.tsx` reserva una columna flexible con `minmax(0, 1fr)` y limita los paneles al ancho disponible. Por debajo de 720 px, la barra lateral se abre encima del editor. El asistente también se convierte en un panel superpuesto cuando el espacio restante no permite conservar 360 px para el editor. Las superposiciones quedan debajo de las barras superiores y encima de la barra de estado; se muestran u ocultan con los controles habituales. Estos ajustes no sobrescriben los tamaños guardados al reducir temporalmente la ventana.

Los divisores de `ResizeDivider.tsx` admiten arrastre con captura del puntero y foco mediante Tab. Las flechas mueven el borde 16 px: izquierda/derecha para paneles laterales, arriba/abajo para la terminal. Tienen nombre, orientación y valor accesibles, además de un indicador de foco. El panel inferior limita su altura para conservar espacio de edición; la aplicación se adapta al reducir una ventana que tenía la terminal muy alta.

Este cambio no altera formatos de persistencia, IPC ni configuración de proveedores IA.
