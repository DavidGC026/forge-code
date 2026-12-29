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
