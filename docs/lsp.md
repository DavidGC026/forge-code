# LSP nativo (TypeScript / JavaScript)

Forge Code incluye un servidor de lenguaje para proyectos TS/JS. Los
proveedores de lenguaje de las extensiones se registran por separado y
pueden convivir con él en Monaco, Símbolos y Problemas.

## Piezas

| Capa | Archivo | Rol |
| --- | --- | --- |
| Main | `electron/lsp-manager.ts` | Spawnea `typescript-language-server --stdio`, framing Content-Length, `initialize` / `initialized` |
| IPC | `lsp:start`, `lsp:stop`, `lsp:request`, `lsp:notification` | El renderer no habla stdio |
| Renderer | `src/lsp/client.ts` | `didOpen` / `didChange` (debounce) / `didClose`, completion, hover, diagnostics, document symbols |
| Conversión | `src/lsp/responses.ts`, `completions.ts` | Rangos, documentación, símbolos, sugerencias y ediciones adicionales |
| Editor | `MonacoWrapper.tsx` | Conserva el análisis sintáctico de Monaco y usa el LSP para los diagnósticos semánticos |
| Outline | `ExplorerPanel` | Símbolos del documento activo |
| Problems | `BottomPanel` + status bar | `publishDiagnostics` → markers y panel |

Cada ventana tiene un proceso y una cola independientes. Cambiar de carpeta,
recargar el renderer o cerrar su ventana cancela las consultas pendientes.
Una respuesta tardía del servidor anterior no puede cerrar el nuevo.
La conexión espera `shutdown` antes de enviar `exit` y limita la espera en
caso de bloqueo.

`electron/lsp/connection.ts` y el adaptador de depuración comparten el lector
por longitud en bytes de `electron/protocol/content-length.ts`. El límite
por mensaje es de 32 MiB para LSP y 8 MiB para DAP. Cada servidor de lenguaje
admite 256 solicitudes en curso, con 20 segundos de espera por consulta.
Solo se envían los métodos de edición que usa Forge.

## Alcance

Lenguajes: TypeScript, JavaScript, TSX, JSX. El binario se resuelve
desde el `typescript-language-server` de las dependencias. El empaquetado
verifica que tanto ese binario como `typescript/lib/tsserver.js` y el
cargador de Monaco estén presentes. La interfaz usa el Monaco local en el
editor y los diffs, sin solicitar scripts al CDN.

electron-builder descarta por defecto los `.d.ts` de `node_modules`. Un bloque
propio en `build.files` añade los `lib*.d.ts` que declaran `Map`, `Promise` o
`Math`. `tsserver` desactiva la lectura de archivos asar, así que TypeScript va
en `asarUnpack` y `electron/lsp/initialize.ts` lo arranca desde
`app.asar.unpacked`. Sin ambas partes aparecen errores falsos en el código.

Mientras arranca el proceso, cada pestaña TS/JS conserva su última versión
para `didOpen`. El cierre de la pestaña o el cambio de carpeta cancela esa
entrega. Si falla el arranque, el cliente no marca el servicio como listo.

## Sugerencias y diagnósticos

Las respuestas se comprueban contra el documento abierto y la versión del
modelo. Escribir, cerrar el archivo o cancelar la consulta invalida los datos
pendientes. Una notificación de diagnóstico con versión debe coincidir con la
enviada al servidor. Sin versión, Forge solo la admite si el archivo está
abierto y no tiene una edición pendiente de envío.

`completionItem/resolve` permite completar el detalle y añadir importaciones
sin cambiar el texto elegido. Antes de mostrar la lista se consultan hasta
tres candidatos con módulo de origen que empiezan por la palabra escrita.
Los demás se resuelven al seleccionarlos. El servidor tiene que anunciar el
símbolo en el proyecto. Forge descarta las ediciones adicionales superpuestas
o fuera del modelo y trata la ayuda como Markdown sin permisos para comandos.
El esquema admite símbolos anidados y listas de ubicaciones del archivo actual.

`tests/smoke/typescript.cjs` abre un proyecto temporal con la aplicación
empaquetada, acepta la importación de un módulo vecino, consulta su ayuda y
deshace la inserción. También verifica que los diagnósticos se actualicen sin
escribir en disco. Otra ventana abre su propio proyecto mientras la primera
edita y recibe avisos de disco en segundo plano. Tras cerrar la segunda,
se vuelve a comprobar el diagnóstico y el árbol de la primera.
Por último abre un archivo con `Map`, `Promise`, `Number` y `Math`, comprueba
que un tipo incorrecto en `Math.max` sea el único error y que Problemas quede
sin entradas de ese archivo al deshacerlo.
El escenario forma parte de `pnpm test:desktop`.

## Remoto

`lsp:start` recibe el path del workspace. Si es `ssh://…`, el cwd no
es un árbol local y el server no ve esos archivos. Hoy el LSP nativo
es para workspaces en disco. Ver
[remote-workspaces.md](./remote-workspaces.md).
