# Integración con la interfaz de Forge

## 6.0 — Barra de estado

`window.createStatusBarItem` admite ambas firmas, prioridad, alineación,
nombre, texto, iconos, ayuda, etiqueta accesible, comandos y visibilidad.
La interfaz aplica los colores de advertencia y error, además de los
colores hexadecimales de texto. Las descripciones Markdown se muestran
como texto en la ayuda. Los cambios de una misma tarea se agrupan.

`window.setStatusBarMessage` apila mensajes por extensión y restaura
el anterior al desechar el último, agotar el tiempo o terminar una promesa.
`languages.createLanguageStatusItem` compara su selector con el editor
activo. **Estado del lenguaje** agrupa estos indicadores por gravedad en
el selector del lenguaje. Muestra actividad, detalles y acciones sin
duplicar los botones generales de la extensión. Escape cierra el cuadro
y devuelve el foco. La prueba de escritorio `virtual.cjs` comprueba ambas
superficies en una misma pestaña.

El host retiene los objetos del comando, incluso argumentos con métodos.
Un clic solo devuelve el identificador interno y la revisión mostrada.
Un elemento oculto, reemplazado o perteneciente a un host anterior ya no
puede disparar un comando. Al salir, Forge espera el cierre del host con
el plazo del protocolo. Una extensión que no responde se termina al vencerlo.

En Linux se instaló el VSIX de `tests/fixtures/extensions/host/status` en un
perfil temporal. El clic en **Revisar** cambió el contador e hizo aparecer un
mensaje temporal. **Texto simple** se ocultó al abrir TypeScript. Desactivar
la extensión retiró también el contador. Otra prueba verificó que una
extensión que demora 350 ms en `deactivate` alcanzó a guardar su estado.
La [prueba con Prettier](./extensions-public-corpus.md) también ejercitó los
indicadores con un paquete externo.

## 6.1 — Proveedores de árboles

El lector conserva `views` y `viewsContainers` junto con el resto del
manifiesto. El evento `onView` se infiere para vistas de extensiones con
`main`. El catálogo de árboles se construye con las extensiones admitidas
por la carpeta y el modo de inicio actuales. Si dos extensiones declaran
el mismo identificador, la primera conserva el control.

`window.createTreeView` y `window.registerTreeDataProvider` reciben
proveedores con `getChildren`, `getTreeItem`, `onDidChangeTreeData` y
resolución diferida de comandos. El host guarda cada elemento original,
incluidos los argumentos no serializables. Admite títulos, descripción,
mensaje, insignia y eventos de visibilidad, selección, expansión y casillas.
Un aviso de cambio invalida el árbol completo y las operaciones en curso.

Cada ventana solo puede solicitar acciones sobre identificadores que haya
recibido en la revisión vigente. Si se cierra o recarga, pierde el acceso.
Los límites por vista son 500 hijos por rama, 4096 elementos y 24 niveles.
El host comparte la lectura de ramas entre ventanas y procesa grupos de
hasta 12 elementos. Las pruebas de `tests/extensions/trees.test.cjs`
cubren dos ventanas, objetos circulares, un árbol de 50 000 elementos,
cambios de generación y cancelación durante la resolución de un comando.

### Barra lateral

Las vistas de `explorer`, `scm`, `debug` y `extensions` aparecen en sus
paneles. Los contenedores personalizados tienen un acceso con el nombre
del manifiesto y un icono de árbol. Actualmente los contenedores de
`panel` también se abren en la barra lateral. Se respeta `order` y se
reevalúa `when` al cambiar el contexto. Las vistas con `collapsed` o
`hidden` comienzan plegadas. Se admite la fuente de iconos de Monaco
incluso antes de abrir un archivo. Las imágenes externas se omiten.

Las flechas recorren y despliegan las ramas. Enter ejecuta la acción,
Espacio alterna una casilla y Ctrl+clic permite selección múltiple si
la extensión la habilita. La identidad de la fila conserva el foco y las
ramas abiertas durante una actualización. Se admiten hasta ocho lecturas
simultáneas por vista. Las casillas se propagan a hijos y padres
salvo que el proveedor gestione el estado manualmente.

En Linux el VSIX local de `tests/fixtures/extensions/host/tree` comenzó
inactivo. Abrir **Calidad** solicitó la raíz, sin pedir los hijos de
**Pruebas del proyecto** hasta expandirla. El teclado permitió marcar
**Formato** y ejecutar **Tipos**. Se verificó la persistencia tras
**Contraer todo** y **Actualizar**, la segunda vista en el Explorador y
la retirada de ambas al desactivar la extensión.

## 6.2 — Visibilidad de las contribuciones

El comando `setContext` publica valores simples, listas y mapas de un nivel.
La extensión que define una clave puede retirarla con `null` o `undefined`.
Los valores desaparecen al descargarla. Forge reserva las claves de
plataforma, recursos, editor, confianza y estado de los paneles. Una
extensión tampoco puede modificar una clave ya asignada por otra.

El evaluador de [condiciones de VS Code](https://code.visualstudio.com/api/references/when-clause-contexts)
interpreta la derecha de una igualdad como un valor incluso sin comillas.
Por ejemplo, `view == forge.checks && viewItem == task` identifica una fila
con el contexto `task`. También entiende comparaciones numéricas, `in` y
`not in`. Para pertenencia, la derecha identifica una clave con una lista
o mapa. Los mapas solo consultan sus propiedades propias. Quedan fuera
las expresiones regulares y los objetos anidados.

## 6.3 — Acciones de vistas y archivos

`editor/title` y `view/title` muestran hasta dos botones de navegación
con iconos de producto. Las demás acciones comparten un menú que admite
teclado. En las filas, `view/item/context` responde al clic derecho y
Mayús+F10. Las acciones con icono del grupo `inline` también aparecen al
pasar el cursor. Las condiciones `when` y `enablement` se evalúan con
el identificador de la vista y el `contextValue` del elemento.

Una acción de fila debe pertenecer a la extensión de la vista, figurar en
su menú y tener un manejador propio. El host pasa al comando el objeto
original y la selección. Los menús de recursos del Explorador y del editor
entregan un `Uri` al manejador. Los iconos de comandos admiten el formato
`$(nombre)`. Las rutas a imágenes de comandos quedan fuera de este soporte.

Con el VSIX `tree` en Linux se seleccionaron **Formato** y **Tipos** con
Ctrl+clic. **Inspeccionar paso** recibió los dos elementos. El botón del
encabezado ocultó y restauró la acción con `setContext`. El menú del
editor ofreció **Comprobar archivo** en un archivo de texto de confianza,
entregó su ruta al comando y desapareció al seleccionar TypeScript.

### Actualizar una instalación anterior

Los registros previos a la primera versión del esquema de contribuciones
pueden omitir las vistas, los iconos de comandos, los patrones de nombres y
las asociaciones de resaltado semántico. Forge completa en memoria solo
estos campos con el manifiesto almacenado bajo la carpeta de la extensión.
Comprueba la ruta física, el identificador, la versión y el tamaño del
archivo. El código de entrada, los permisos, el estado habilitado y las
preferencias proceden del registro. Consultarlo no escribe la configuración.

En Linux se abrió un perfil aislado en el que faltaban los campos de
vistas e iconos de `tree`. El menú de la fila y los dos encabezados
funcionaron. Al cerrar se verificó que esos campos seguían ausentes en el
registro en disco.

## 6.4 — Marcas del editor

`window.createTextEditorDecorationType` crea un estilo y
`TextEditor.setDecorations` sustituye sus rangos en ese documento.
Se admiten colores de texto y fondo, peso, cursiva, subrayado, bordes,
opacidad, línea completa, indicadores en la regla de desplazamiento,
texto añadido antes o después de un rango y ayuda al pasar el cursor.
Las variantes claras y oscuras se vuelven a aplicar al cambiar el tema.
Monaco conserva la posición de las marcas al escribir según
`DecorationRangeBehavior`. Los textos añadidos son solo visuales.

El host reúne las actualizaciones del mismo turno. Los datos entrantes
deben coincidir con el documento y la revisión. Cada estilo admite hasta
4096 rangos por archivo y la ventana admite hasta 16 384 en conjunto.
El texto de ayuda se muestra sin HTML ni comandos. Solo se aceptan
propiedades y formatos acotados. No hay imágenes, CSS libre ni iconos
de margen. Al cerrar el documento, desechar el estilo o desactivar la
extensión se retiran sus marcas y sus reglas de presentación.

En Linux, el VSIX de `tests/fixtures/extensions/host/marks` detectó dos
palabras `TODO` en un archivo de texto. Se comprobó el color, el texto
virtual y la ayuda. Al escribir cuatro caracteres delante del primer
rango, solo ese rango se desplazó. Se probaron el borrado, la reaplicación
y la eliminación definitiva del estilo. Tras deshacer la escritura y
guardar, el contenido del archivo coincidió con el original.

## 6.5 — Tema activo

Las extensiones reciben `window.activeColorTheme`, los cuatro valores de
`ColorThemeKind` y `onDidChangeActiveColorTheme`. El tipo y el identificador
se envían durante la inicialización y se vuelven a comprobar al finalizar
el arranque. Dos temas oscuros diferentes también producen un cambio.
El selector puede guardar un tema instalado antes de abrir el primer editor.

Con los VSIX de prueba `marks` y `semantic` se eligió **Papel de prueba**
antes de abrir el archivo. Luego se cambió a **Forge Dark**, a **Mirador
noche** y de nuevo a **Papel de prueba**. La extensión registró la secuencia
de tipos 1, 2, 2 y 1. Las anotaciones conservaron la posición desplazada
por una edición anterior y cambiaron de color. Al reiniciar, tanto el host
como el editor recuperaron el tema claro.

## 6.6 — Iconos de acciones

Los temas de `productIconThemes` tienen un selector propio en
**Extensiones → Iconos de acciones**. Las contribuciones de `icons`
pueden asociar un nombre a otro icono o a un carácter de una fuente.
Se usan en árboles, menús de acciones y mensajes de la barra de estado.
La selección tiene prioridad sobre los iconos integrados. Los iconos de
archivos del Explorador y el tema de color siguen teniendo ajustes propios.

Solo se leen fuentes TTF, OTF, WOFF o WOFF2 dentro del paquete, hasta
2 MiB por archivo y 4 MiB de datos codificados por extensión. El navegador
carga los datos bajo nombres internos. Al cambiar de tema se descartan las
cargas antiguas y las fuentes que dejan de usarse. Si una fuente no se
puede leer, se conserva el símbolo integrado. Los botones nativos que no
usan la API de iconos siguen el diseño de Forge.

En Linux se instalaron los VSIX de prueba `tree`, `status` y `symbols`.
Este último incluye una fuente original de dos glifos. **Rombo lineal**
cambió el árbol de Calidad y el indicador Revisar. Se comprobó el
reinicio, la vuelta a **Predeterminados** y la retirada de la fuente al
desactivar el VSIX. La selección de colores y de iconos de archivos no
cambió.

## 6.7 — Proveedores de control de versiones

El panel **Git** admite otros proveedores mediante `scm.createSourceControl`.
Cada uno puede publicar grupos, recuentos, etiquetas, iconos de tema, comandos
por recurso, un mensaje editable con plantilla y acciones. **Ctrl+Enter** aplica
el mensaje al proveedor que tiene el foco. Las acciones de estado del proveedor
se muestran junto a su mensaje. Los menús de proveedor, grupo y recurso
entregan al comando de la misma extensión el objeto que registró.

El host conserva los argumentos. Forge descarta los índices obsoletos y
desactiva las operaciones en modo restringido. Al comparar, comprueba ambas
rutas con las reglas de `workspace.fs`. El original debe ser un archivo
accesible. Se comparan textos UTF-8 en disco de hasta 2 MiB por versión.
No se leen revisiones virtuales de otros sistemas de control de versiones.
Se muestran hasta 2000 archivos y 64 grupos por proveedor.

Se comprobó el VSIX de prueba `scm` en un repositorio local con `borrador.txt`
y `anterior.txt`. Se guardó una nota, se movió un recurso desde el menú
contextual y se restauró con el botón del proveedor. Tras comparar ambas
versiones, se abrió el texto editable y se retiró el proveedor. Git conservó
sus propios cambios. La comparación de Git y la del VSIX mostraron una línea
añadida y otra eliminada. Al salir se liberaron ambos modelos temporales.

## 6.8 — Enlaces de extensiones

El paquete declara el esquema `forge`. Un enlace como
`forge://forge-tests.link/volver` se dirige a la extensión con esa identidad.
Hace falta un espacio de confianza, un manejador vigente o la activación
`onUri` y una confirmación nativa por enlace. Solo se activa el destinatario.
Forge acepta el enlace como argumento al abrir el programa y lo entrega a
la instancia del mismo perfil si sigue abierta. La asociación del esquema
con el escritorio depende de la instalación. Forge no cambia el navegador
ni las preferencias de protocolos al arrancar.

`window.registerUriHandler` admite un registro por extensión.
`env.asExternalUri` acepta HTTPS y enlaces destinados al propio paquete.
`env.openExternal` solicita permiso antes de abrir HTTPS o entregar
un enlace de Forge. No abre otros protocolos ni crea túneles. El aviso
omite la consulta y el fragmento. Una respuesta pendiente caduca al cambiar
de host, perder la confianza o sustituir el receptor.

En Linux se inició el editor empaquetado con una devolución de prueba para
el VSIX `link`. El diálogo permitió activarlo y el manejador recibió la ruta,
consulta y fragmento. Se rechazaron una solicitud de segunda instancia y
otra de navegador. Solo se recibió una segunda ruta tras autorizarla.

## 6.9 — Proveedores de autenticación

En una carpeta de confianza, Forge reconoce `contributes.authentication`
y `onAuthenticationRequest`. El proveedor se activa al solicitar su
identificador. `authentication.getSession` admite acceso silencioso,
creación, nueva sesión y olvido de la preferencia. Si hay dos extensiones
que declaran el mismo proveedor se bloquea su registro.

Las credenciales viven en el proceso de extensiones. El proveedor decide
cómo conservarlas y dispone de `context.secrets`. El servicio de permisos
envía a la ventana nativa solo datos de presentación, como los nombres
de las cuentas y los permisos solicitados. El proceso de la interfaz
principal recibe la lista de proveedores. Los permisos de uso son temporales,
por extensión solicitante, proveedor, cuenta, sesión y conjunto exacto de
permisos. Se descartan al reiniciar el host. Los cambios de sesión notifican
la identidad del proveedor y retiran permisos afectados.

**Proveedores y agentes → Cuentas de extensiones** permite olvidar permisos
sin cerrar la sesión o elegir la cuenta que se va a desconectar. Se muestran
hasta 64 sesiones por consulta y se admiten hasta 32 permisos por petición.
El acceso queda separado de las credenciales GitHub y de los proveedores
de IA que utiliza Forge.

Se probaron los VSIX `auth` y `consumer` en Linux con cuentas ficticias.
El acceso silencioso inicial no obtuvo credenciales. Se rechazó una solicitud,
se autorizó la segunda cuenta y se retiró el permiso. La creación y el cierre
de una tercera cuenta generaron los eventos esperados. Al retirar la confianza
durante la solicitud se cerró el diálogo. Al recuperar la confianza fue
necesario autorizar de nuevo.

## 6.10 — Iconos del Explorador y las pestañas

Las imágenes locales y los glifos de fuentes se aplican a la raíz,
carpetas y archivos del Explorador y a las pestañas de documentos.
Se admiten asociaciones por nombre, carpeta contenedora, sufijo compuesto
y lenguaje, además de las variantes `light`, `highContrast` y
`hidesExplorerArrows`. Al cambiar de selección se retiran las fuentes
anteriores. La lectura limita a 32 KiB cada imagen y a 12 MiB sus datos
codificados por extensión. Los archivos ausentes, externos o que salen
del paquete se omiten sin descartar el resto del tema.

En Linux se instaló `symbols` junto a `marks`. **Rombo de archivos**
mostró la raíz SVG y el icono alternativo en la pestaña de `tareas.txt`
aunque faltaba la imagen asignada a `txt`. Pasar de **Forge Dark**
a **Papel de prueba** cambió tanto el glifo como su color. Al desactivar
el paquete se recuperaron los iconos integrados y se liberó la fuente.

## 6.11 — Mostrar elementos y propagar casillas

`TreeView.reveal` usa `getParent` y carga las ramas necesarias para abrir la
vista y llegar a la fila. Puede seleccionar, enfocar y desplegar hasta tres
niveles adicionales. El proveedor puede reconstruir objetos si asigna un
`TreeItem.id` estable. La interfaz confirma que apareció la fila en la
ventana solicitada. Una ruta cíclica, una revisión antigua o un cambio de
ventana no pueden confirmar la solicitud de otra vista.

Al marcar un grupo se actualizan sus descendientes cargados. Si se abren
ramas después, sus casillas heredan la marca del padre. Al desmarcar
un hijo se actualizan los padres. `manageCheckboxStateManually` conserva
el control individual de los elementos.

Se probó **Mostrar verificación de tipos** desde el Explorador con el VSIX
`tree` inactivo, desde una rama cerrada y desde una vista plegada. Se
confirmó la selección de **Tipos** sin ejecutar la acción de la fila.
Al marcar el grupo se notificaron cuatro cambios. Desmarcar **Tipos**
actualizó el hijo y el grupo, conservando marcadas las otras dos filas.

### Submenús de extensiones

Una extensión puede declarar `contributes.submenus` y anidar sus acciones
en el Explorador, las vistas, los árboles, el editor y los menús de control
de versiones. Cada comando sigue autorizado bajo su menú raíz y conserva
las condiciones `when` de todos sus antecesores y el `enablement` propio.
Las ramas sin acciones visibles desaparecen. La normalización ignora
referencias sin declarar y ciclos y acota la expansión a cinco niveles,
16 384 visitas y dos millones de caracteres aproximadamente.

Las flechas, Intro y Escape permiten entrar, volver y recuperar el foco en
el elemento anterior. El panel usa una sola columna y se ajusta a la
ventana. En el menú contextual nativo de Monaco una entrada abre el
submenú junto al cursor. El comando final recibe la URI del archivo.
Los identificadores de submenú son locales a cada extensión. La prueba
`tests/smoke/submenus.cjs` usa el Explorador, la barra de acciones y el
menú que abre Mayús+F10, y vuelve a comprobarlos tras retirar la extensión.
