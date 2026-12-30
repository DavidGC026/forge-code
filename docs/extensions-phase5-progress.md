# Proveedores de lenguaje y diagnósticos

El [plan de extensiones](./extensions-roadmap.md) sitúa este trabajo en
el Milestone 5. El código de cada extensión se ejecuta en el host. Main
comprueba la procedencia, las rutas y la revisión del documento antes de
enviar los resultados al editor.

## 5.0 — Colecciones de diagnósticos

La API incluye `Diagnostic`, `DiagnosticSeverity`, `DiagnosticTag`,
`DiagnosticRelatedInformation`, `Location`, `createDiagnosticCollection`,
`getDiagnostics` y `onDidChangeDiagnostics`. Una extensión puede publicar
por recurso o por lote, consultar la colección, vaciarla o desecharla.
Los objetos de la extensión permanecen en Node. Las rutas se verifican
incluso cuando el archivo no está abierto porque el panel permite abrirlas.

Monaco usa un propietario distinto para las marcas de las extensiones y
del LSP nativo. **Problemas** combina las dos fuentes y selecciona el rango
al hacer clic. Al cambiar el documento, quitar la extensión o terminar el
host, los avisos afectados se retiran. Se descartan los resultados de
versiones anteriores y los que terminan de validarse después de un borrado.

Se publican como máximo 1000 diagnósticos por archivo y extensión, 10000
en total y dos millones de caracteres de mensajes. La vista incluye
mensaje, nivel, código, fuente y etiquetas. La información relacionada
está disponible en el host. `languages.getDiagnostics` reúne las colecciones
de extensiones de esa generación. La lista de Problemas también muestra
los errores del LSP nativo.

En Linux se probó el VSIX `tests/fixtures/extensions/host/language` en
la aplicación empaquetada. Un error de tipos y un aviso `FIXME` aparecieron
juntos. El aviso seleccionó exactamente las columnas 4 a 9 de la segunda
línea. La edición lo retiró, deshacer lo restituyó y deshabilitar la
extensión conservó el error del servidor nativo. Volver a habilitarla
restauró ambas fuentes sin reabrir el archivo.

## 5.1 — Formato y ayuda durante la edición

El host admite `registerDocumentFormattingEditProvider`,
`registerDocumentRangeFormattingEditProvider`,
`registerOnTypeFormattingEditProvider`, `registerCompletionItemProvider`,
`registerHoverProvider` y `registerSignatureHelpProvider`. La opción
**Formato al escribir** se guarda en Preferencias y empieza desactivada.

**Formateador** permite elegir el motor integrado, una extensión activa o el
modo automático. Este último da prioridad a una extensión con selector
aplicable aunque Monaco cargue su propio motor después. La selección se
conserva entre sesiones. Si la extensión elegida falta, el panel indica
que está inactiva y queda disponible el motor integrado de cada lenguaje.
La elección es global y afecta al formato de documento, selección y al escribir.

Cada proveedor se registra con su extensión y sus disparadores.
`languages.match` puntúa lenguaje, esquema, comodines, globs y
`RelativePattern`. Los filtros de notebook quedan excluidos del editor
de texto. El editor sincroniza la última edición antes de pedir resultados.
El host y main cotejan la revisión. Al escribir, cerrar la pestaña o
desechar el proveedor se cancela la petición. La cancelación de una ventana
no afecta a otra con el mismo identificador de petición. El plazo de una
petición al host es de diez segundos.

El completado admite texto, snippets, ediciones adicionales y listas
incompletas. Se limita a 2000 sugerencias por respuesta. La documentación
se muestra sin privilegios de comandos ni HTML y convierte imágenes Markdown
en enlaces. La sección 5.8 explica la resolución diferida.

En el editor empaquetado para Linux, el VSIX `language` formateó
`total=3`, convirtió la selección en mayúsculas y añadió un espacio al
teclear el punto y coma con la opción activada. El completado insertó
`forgeSuma(a, b)` con el primer argumento seleccionado. Se verificaron
la firma, el número de revisión en la ayuda, la cancelación de una consulta
lenta al cambiar el texto y la retirada de los proveedores al deshabilitar
la extensión.

## Configuración de proveedores

El host recibe la decisión de confianza y conserva el origen de cada
preferencia. `workspace.getConfiguration('sección')` expone propiedades
enumerables, `get`, `has`, `inspect` y `update`. Los eventos
`onDidChangeConfiguration` se emiten después de aplicar los nuevos datos.
`affectsConfiguration` respeta los segmentos de cada clave. Cambiar de
carpeta o cambiar la confianza reinicia el host de la carpeta única.

En modo restringido el host omite los valores de proyecto para las claves
marcadas como restringidas. Solo se permite escribir en una carpeta de
confianza y sobre preferencias declaradas por la propia extensión.
El ámbito de usuario es explícito. El ámbito predeterminado es la carpeta
abierta. Una clave sin valor borra la preferencia de ese ámbito.
El archivo `.forge/settings.json` se reemplaza por escritura atómica.
Forge conserva los archivos dañados y rechaza enlaces en `.forge` y
`settings.json`. Los ajustes `language-overridable` admiten
[valores por lenguaje](./extensions-phase4-progress.md#configuración-por-lenguaje).
No se admiten ajustes por varias raíces.

## 5.2 — Acciones rápidas y CodeLens

El host admite `registerCodeActionsProvider` y `registerCodeLensProvider`.
Las acciones reciben el rango, el motivo, la clase solicitada y los
diagnósticos de las extensiones que se solapan con el rango.
`resolveCodeAction` puede completar la edición al elegir la acción.
Se validan las versiones de los documentos abiertos, incluidos los de un
segundo archivo, antes de enviar el cambio a `workspace.applyEdit`.

Monaco recibe títulos y referencias numéricas, mientras el host conserva
argumentos, callbacks y objetos de edición. Se comprueban ventana, archivo,
versión, proveedor y extensión. Una edición, la retirada del proveedor o
un cambio de generación invalida sus referencias. Cada respuesta contiene
hasta 256 acciones o lentes. El host conserva como máximo 2048 referencias.
`resolveCodeLens` se ejecuta antes de mostrar el resultado y
`onDidChangeCodeLenses` actualiza los enlaces.

El VSIX `language` mostró **Revisiones 0** sobre una línea con `FIXME`.
Un clic incrementó el contador. La acción **Marcar como revisado**
cambió el texto por `HECHO` y ocultó la lente. Deshacer la restauró.
El [VSIX de ESLint](./extensions-public-corpus.md) también publicó
diagnósticos y aplicó correcciones con su propio servidor.

## 5.3 — Navegación y símbolos

**F12** abre la definición. **Mayús+F12** muestra las referencias y
**Ctrl+Mayús+O** permite filtrar los símbolos del archivo. La paleta también
ofrece declaración, definición de tipo e implementación. Monaco usa los
proveedores de resaltado, plegado y expansión de selección. **Símbolos** en
el explorador presenta los resultados a medida que llegan, conserva la
jerarquía y unifica los duplicados por nombre y posición.

El host convierte tanto `Location` como `LocationLink` y respeta los rangos
de origen y selección. Admite hasta 2000 ubicaciones y verifica permisos de
lectura para hasta 128 rutas distintas por consulta, en lotes de ocho. El
proceso principal vuelve a comprobar el destino al abrirlo. La autorización
se asocia a ventana, registro, documento y versión. Caduca al cerrar,
cambiar el texto o retirar el proveedor. Solo se admiten archivos y SSH.

Prueba en Linux con el VSIX `language` y la aplicación empaquetada. En
`origen.txt`, escribe tres líneas con `ver destino`, `otro destino` y `fin`.
En `definición final.txt`, coloca `destino` después de dos espacios al inicio
de la segunda línea. Se verificaron tres símbolos, tres referencias en dos
archivos y la selección exacta de la palabra al navegar desde la paleta,
el explorador y el teclado. También se comprobaron el plegado y la selección
expandida. El caso remoto se probó con un servicio simulado.

### Símbolos de proyecto y jerarquías

**Ctrl+T** o **Ctrl+P** seguido de **#** busca símbolos en el proyecto.
La apertura activa `onWorkspaceSymbol` aunque no haya pestañas. Forge combina
`registerWorkspaceSymbolProvider` con `workspace/symbol` del servidor de
TypeScript y JavaScript desde que se abre un archivo compatible. Ordena los
resultados, agrupa duplicados y puede solicitar `resolveWorkspaceSymbol` al
elegir un destino. Si la ubicación abarca todo el cuerpo, el editor busca
el nombre en la primera línea de la declaración.

**Mayús+Alt+H** abre la jerarquía de llamadas. La paleta también ofrece
**Jerarquía de tipos**. Las flechas derecha e izquierda recorren el grafo,
los botones cambian la dirección y **Enter** abre el símbolo seleccionado.
Los proveedores `registerCallHierarchyProvider` y `registerTypeHierarchyProvider`
reciben los objetos originales, incluidos sus datos privados. Cada referencia
pertenece a una ventana, un proveedor y la revisión de origen. El host conserva
hasta 4096 objetos y la vista muestra los últimos 32 niveles. Las consultas
caducan al editar, cerrar o retirar el proveedor. Cada apertura vuelve a validar
el destino, también en el servidor integrado. Las pruebas de escritorio
`symbols` y `typescript` cubren ambas rutas de navegación.

Las extensiones pueden consultar `TextEditor.options` con `tabSize`,
`insertSpaces` e `indentSize` del modelo y escuchar
`onDidChangeTextEditorOptions`. Cambiar opciones desde el host sigue pendiente.

## 5.4 — Renombrar un símbolo

Una extensión puede implementar `registerRenameProvider`. Si proporciona
`prepareRename`, Forge valida el rango indicado y usa el nombre sugerido.
En su ausencia, toma la palabra bajo el cursor. El campo de edición aparece
con **F2**, desde la paleta o con el menú contextual. **Esc** lo descarta.
**Intro** pide a `provideRenameEdits` un `WorkspaceEdit` de texto.

Forge conserva la propuesta en el host y da al editor una referencia de un
solo uso, con el número de archivos y cambios. Si se toca otro archivo, se
presenta la lista con las rutas y el número de sustituciones. Tras aceptar,
se vuelve a comprobar la revisión de los documentos, el contenido leído del
disco y el registro de la extensión. Solo se aceptan hasta 256 archivos y
4 MiB de datos serializados por propuesta. Una pestaña abierta queda
modificada. Un archivo cerrado se guarda en disco. Si `openTextDocument`
ya había leído el archivo cerrado, Forge compara la huella del texto y
actualiza la instancia del host cuando se confirma la escritura.

La validación cubre el conjunto antes del primer cambio. Un fallo de E/S
posterior puede dejar cambios parciales. Se informa cuántos archivos ya
cambiaron. **Ctrl+Z** revierte el cambio del editor activo. No existe una
operación global de deshacer entre el editor y el disco.

Con el VSIX `language` de la prueba anterior se verificaron **F2**, el menú,
la paleta, rechazo de nombres con espacios y deshacer dos sustituciones de
una vez. Al cambiar la tercera línea de `origen.txt` a `proyecto` también se
propone editar `definición final.txt`. Se probaron cancelación, modificación
externa durante la revisión y confirmación tras más de cinco segundos.
La operación aceptada notificó tres cambios en dos archivos.

## 5.5 — Enlaces, colores, pistas y edición vinculada

- **Enlaces**. `registerDocumentLinkProvider` admite el destino directo y la
  resolución al hacer clic. Forge comprueba de nuevo el acceso a archivos
  locales o SSH, interpreta anclas como `#L2:3` y pide confirmación para HTTPS.
  Las direcciones con credenciales y los esquemas de comandos se descartan.
  Si se pulsa una marca que Monaco todavía está actualizando, Forge vuelve a
  consultar el proveedor y comprueba que sigan coincidiendo el texto y el rango.
- **Colores**. `registerColorProvider` recibe RGBA entre cero y uno. El
  selector de Monaco aplica la representación de color que devuelve la
  extensión, incluidos los cambios adicionales de texto.
- **Pistas**. `registerInlayHintsProvider` admite etiquetas simples o por
  partes, márgenes, ayudas en Markdown limitado y cambios al hacer doble clic.
  Forge resuelve los detalles bajo demanda. Los cambios del proveedor invalidan
  la caché. Se excluyen comandos y destinos interactivos en las partes.
  **Pistas en el código** permite ocultarlas en Preferencias.
- **Edición vinculada**. Está desactivada de inicio. Cuando se activa, Forge
  usa `registerLinkedEditingRangeProvider` para editar juntas las regiones
  idénticas y sin solapamiento. Se conserva el patrón de palabras del lenguaje.

Prueba reproducible con el VSIX `language`, la definición de la sección 5.3
y este archivo `detalles.txt` en la misma carpeta.

```text
guía web comando
color carmín
total(3)
<nodo>dato</nodo>
```

En Linux se comprobaron la apertura local en la línea 2, columna 3, la
cancelación de la pregunta para HTTPS y la ausencia de enlace en «comando».
La muestra de color pasó de `#e05a68` al nuevo valor elegido. La pista
«cantidad» se insertó con doble clic y se verificó su actualización por evento.
La opción de edición vinculada persistió tras reiniciar y editó ambas etiquetas.
Los tres tipos de edición se revirtieron con **Ctrl+Z**.

## 5.6 — Detección de lenguajes de extensiones

Forge consulta las asociaciones activas antes de usar sus asignaciones
integradas. La prioridad es nombre exacto, patrón de nombre o ruta y sufijo.
Entre patrones o sufijos gana el más largo y en un empate gana la primera
contribución activa. Se compara sin distinguir mayúsculas. Se admiten hasta
128 patrones por lenguaje y 512 en total. Un patrón inválido se omite.
La selección inicial de Forge se basa en la ruta del archivo.

Al instalar, deshabilitar o retirar una extensión, Forge revisa las pestañas
de texto y conserva el contenido sin guardar. Si cambia el lenguaje, el host
recibe un cierre y una apertura antes de volver a publicar el editor activo.
El VSIX `semantic` activa el lenguaje `mirador` al abrir `Miradorfile`,
`mirador-demo.inc` o `ejemplo.mirador.txt`. Se verificaron las tres rutas,
la gramática TextMate y la conservación de los cambios y de deshacer al
deshabilitar y volver a habilitar el lenguaje con la pestaña abierta.

## 5.7 — Resaltado semántico

Forge implementa los proveedores de tokens de documento y de rango, la
leyenda, el constructor y las ediciones incrementales. El contrato se basa
en la [guía de resaltado de VS Code](https://code.visualstudio.com/api/language-extensions/semantic-highlight-guide).
El constructor admite posiciones UTF-16 numéricas y rangos de una línea
con tipos y modificadores por nombre.

Los identificadores originales se quedan en el host. Se guarda la última
respuesta de hasta 16 pares de documento y proveedor. Cada respuesta admite
100 000 tokens, hasta 1024 tipos, 32 modificadores y el límite general de
4 MiB del canal. Una edición incremental inválida hace que se solicite de
nuevo el documento completo. Se descartan rangos fuera del texto, entradas
solapadas y respuestas de otra versión. La retirada del proveedor, su evento
de actualización o el cierre del documento eliminan la copia anterior.

Una regla explícita de `semanticTokenColors` tiene prioridad sobre las
asociaciones de `semanticTokenScopes`. Se admiten selectores de tipo,
modificadores y lenguaje, además de estilos heredados con `include`.
La traducción entre ámbitos de TextMate y reglas de Monaco es aproximada.
En temas con `semanticHighlighting: false` se omiten estos proveedores.
Los tipos desconocidos sin asignación conservan el color léxico.

### Prueba en Linux

Se abrió este texto con el VSIX `semantic` de la sección anterior.

```text
crear muestra "hola" // Mirador
usar muestra
```

En `ejemplo.mirador.txt` se observó una petición completa, otra incremental
al escribir y otra al deshacer. El comando del fixture `forge.semantic.refresh`
cambió el tipo de la declaración sin modificar el texto. En `Miradorfile`
se solicitó un rango. En Forge Dark la declaración fue turquesa y negrita,
mientras que el comentario y la cadena mantuvieron el color de la gramática.
Al elegir **Mirador noche** la declaración pasó a `#FBB65D` y la variable
heredó `#BCD7FB` del tema base. Se comprobó la vuelta a Forge Dark sin
volver a abrir el archivo.

## 5.8 — Detalles de las sugerencias

Al destacar una opción, Monaco puede pedir `resolveCompletionItem` al
proveedor. El objeto original permanece en el host. Solo se actualizan
la documentación, los detalles y las ediciones adicionales. El texto
ofrecido, su etiqueta, el orden y los rangos de inserción y reemplazo
quedan fijados al construir la lista. También se admiten las etiquetas
con descripción, la marca de obsolescencia y `keepWhitespace`.

La petición pertenece a la misma ventana, proveedor, archivo y revisión.
El host mantiene hasta 8192 referencias compartidas con enlaces y pistas.
Cambiar el contenido cancela una respuesta pendiente. Las sugerencias
sin resolutor no ocupan entradas en ese registro.

Con el VSIX `language` de prueba en Linux se abrió `lazy.txt` con
`// prueba` y `forge` en dos líneas. Ctrl+Espacio produjo una consulta de
detalles para `forgeSuma`. Tab insertó la importación al principio del
archivo y el fragmento con el primer argumento seleccionado. Ctrl+Z
restauró el texto original en un paso.

## 5.9 — Validación declarativa de JSON

Forge asocia los patrones de `contributes.jsonValidation` al servicio JSON
de Monaco. Los avisos en el editor y las sugerencias usan el mismo esquema.
Cada regla conserva sus exclusiones. Los nombres exactos como
`.prettierrc` reciben el lenguaje JSON cuando no hay una asociación más
específica. Una regla con exclusiones o comodines solo participa en la
validación de documentos que ya usan JSON. También se reconoce `.jsonc`.

El lector resuelve archivos JSON y JSONC del paquete, referencias relativas
y fragmentos. Cada versión tiene su propio espacio de nombres. Para
Prettier y ESLint hay tres archivos de
[SchemaStore con licencia y revisión fijas](../electron/assets/schemastore/SOURCE.md).
Los esquemas se registran en memoria. Los enlaces de archivos, rutas que
salen del paquete y direcciones externas sin copia se descartan junto
con la regla que depende de ellos. La ficha informa de la carga parcial.
El editor no descarga esquemas de Internet. El soporte se limita a las
características del servicio JSON de Monaco. Se omiten los cambios de
base que pueda indicar `$id`.

Cada extensión admite 64 reglas, 32 patrones por regla, 32 recursos,
1 MiB por archivo y 2 MiB de archivos en conjunto. El límite de lectura
para todas las extensiones es de 16 MiB. Las instalaciones anteriores
recuperan las reglas de su manifiesto local. El modo seguro y la
desactivación retiran las asociaciones, incluso si hay una lectura en curso.

`tests/smoke/schemas.cjs` verifica la referencia a un fragmento de otro
archivo, una exclusión, dos avisos en el mismo manifiesto y el cambio de
lenguaje con una pestaña abierta. Las [pruebas con paquetes de Open VSX](./extensions-public-corpus.md)
cubren tres versiones de extensiones en perfiles existentes.


## Pegado asistido

`registerDocumentPasteEditProvider` permite preparar texto al copiar,
transformarlo al pegar y resolver el cambio elegido. El editor usa los eventos
de usuario de Monaco. No lee el portapapeles en segundo plano. Solo participa
el host Node en una carpeta local de confianza. Los objetos auxiliares de
`DataTransfer` permanecen en el host y se asocian al identificador de la copia.

Se aceptan hasta 512 Ki caracteres, 100 selecciones y 32 propuestas por
proveedor. La primera opción aplicable respeta `yieldTo`. Una plantilla usa el
motor de snippets y un cambio de texto con ediciones adicionales se aplica
en una sola operación de deshacer. Se omiten combinaciones de plantilla y
ediciones adicionales, cambios de otros archivos y propuestas solapadas.
El pegado de archivos, líneas completas o textos distintos por cursor conserva
el comportamiento de Monaco. Si no hay propuesta o transcurren 1,5 segundos,
se pega el texto original siempre que el editor y la selección sigan vigentes.

Prueba de escritorio en una pantalla privada con la app ya empaquetada
en Linux. Usa el portapapeles de esa pantalla y verifica la preparación de
metadatos, la resolución, el cursor, deshacer y el caso sin propuestas.

```sh
xvfb-run -a env FORGE_ISOLATED_CLIPBOARD=1 node tests/smoke/paste.cjs
```
