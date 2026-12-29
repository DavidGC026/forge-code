# Tienda y mantenimiento de extensiones

## M10.1 · Instalaciones y perfil

La versión elegida al resolver dependencias viaja hasta el instalador. Se
verifican el identificador y la versión del VSIX antes de promoverlo. Una
respuesta inesperada del catálogo deja intacta cualquier instalación con
ese otro identificador. Cada VSIX tiene su propia transacción. Las
dependencias aprobadas antes de un error de la raíz se conservan.

El instalador valida la versión antes de preparar un directorio privado
aleatorio. Al reemplazar una versión mantiene una copia hasta que el registro
acepta el cambio. Un error de escritura restaura la carpeta que había. Una
reinstalación conserva la versión anterior para **Revertir**. La reversión
comprueba de nuevo el identificador y la versión del manifiesto. La
desinstalación modifica primero el registro, de modo que un error al
persistirlo no elimine los archivos del paquete activo.

El editor y el instalador usan el mismo escritor de `forge-config.json`.
La actualización se escribe en un temporal con permisos privados y se
sincroniza antes de renombrar. Un perfil dañado se conserva y el barrido
de carpetas huérfanas requiere un inventario legible y completo.

Las pruebas de `tests/extensions/package-store.test.cjs` y
`tests/editor/profile-config.test.cjs` simulan errores de persistencia,
versiones e identidades distintas, reinstalación y perfiles incompletos.
El alcance es el manejo de errores detectados durante el proceso. Una
interrupción física entre los renombres y la escritura del registro no
equivale a una transacción de base de datos.

## M10.2 · Lectura de archivos VSIX

Forge lee una sola copia de cada ZIP y valida el directorio central, las
cabeceras locales, los descriptores, los intervalos de datos, la longitud y
el CRC de cada archivo extraído. El lector admite entradas STORED y DEFLATE,
un volumen y nombres UTF-8. Rechaza archivos cifrados, ZIP64, enlaces,
duplicados que solo difieren en mayúsculas o normalización Unicode y
colisiones entre archivos y carpetas. Las escrituras en staging son exclusivas.

| Límite | Valor |
| --- | --- |
| Archivo VSIX comprimido | 256 MiB |
| Manifiesto | 2 MiB |
| Archivo individual | 128 MiB |
| Contenido extraído | 512 MiB |
| Entradas bajo `extension/` | 20 000 |
| Expansión para entradas de más de 4 MiB o contenido total de más de 8 MiB | 500 veces |

Se comprueba el tamaño declarado antes de preparar el directorio de
instalación y se limita la salida de descompresión a ese mismo tamaño.
Las pruebas abarcan paquetes truncados en cada posición, discrepancias de
cabeceras y rutas ambiguas. Se leyeron también los dos VSIX y ambos paquetes
de firma del [corpus público](./extensions-public-corpus.md). El CRC
detecta corrupción accidental y se comprueba por separado de la firma.

Referencias del [formato ZIP](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT)
y de los [límites de zlib](https://nodejs.org/api/zlib.html).

## M10.3 · Versiones y procedencia

El adaptador consulta la [API de Open VSX](https://open-vsx.org/v3/api-docs).
Prioriza el paquete de la plataforma local y admite los destinos universal
y web. Filtra las versiones por `engines.vscode`, disponibilidad y canal.
El canal estable excluye preliminares. El canal de prueba admite ambas.
La lista reciente se acota a seis páginas de cien resultados y se detiene
cuando reúne al menos sesenta versiones para el equipo o agota el listado.
La selección de una versión exacta usa una consulta independiente. Las
consultas iguales comparten una caché de un minuto, salvo si fallan.

La descarga usa la URL de esa versión. El cliente omite credenciales, limita
tiempo y bytes recibidos y comprueba el origen antes de cada redirección.
Solo admite la API HTTPS del registro y su CDN de Eclipse como destino de
redirección. Se verifica la huella SHA-256 publicada y, si se anuncia una
firma, la firma Ed25519 de los bytes completos con la clave pública obtenida
de la API. Una firma incompleta o inválida cancela la instalación. La
extracción vuelve a comprobar la huella antes de activar la copia.

El registro conserva la procedencia de cada versión, incluso tras revertir.
Distingue VSIX local, firma verificada, solo huella y sin comprobante. La
clave y los comprobantes proceden del mismo registro. La firma acredita
el archivo distribuido por ese servicio. No evalúa el comportamiento
del código, la identidad del editor ni cambios en la carpeta extraída.
Forge verifica la firma del archivo completo y deja la revisión del
manifiesto de firma al ensayo independiente con
[node-ovsx-sign](https://www.npmjs.com/package/node-ovsx-sign).

Las pruebas de `open-vsx.test.cjs` usan un registro simulado y claves
efímeras. En Linux también se probó el registro público con Electron.
Se instalaron Prettier 11.0.3 y ESLint 2.4.4, se seleccionó Prettier
10.4.0, se detectó la actualización y se revirtió a 11.0.3. Las tres
huellas coinciden con el [corpus](./extensions-public-corpus.md).

## M10.4 · Dependencias y paquetes opcionales

El instalador resuelve el árbol de dependencias obligatorias antes de
descargar la raíz. Si el VSIX declara otra dependencia, se mantiene su
extracción en espera hasta comprobarla. Un error retira esa preparación
sin cambiar la versión activa. Los elementos de `extensionPack` se intentan
después y de forma independiente. Un elemento opcional con dependencias
incompletas deja el resto disponible.

Cada operación tiene un límite de 32 identificadores, comparte las consultas
entre ramas y reconoce los ciclos. Se conservan versiones ya instaladas de
las dependencias. Si se instaló parte del árbol antes de fallar la raíz, el
editor sincroniza esos cambios con el host y actualiza la lista. Actualizar
un tema respeta el tema que el usuario había elegido.

## M10.5 · Búsqueda y fichas

El catálogo limita y normaliza las respuestas de búsqueda y detalle
en un solo adaptador. El siguiente desplazamiento se calcula con las
filas recibidas, incluso si Open VSX informa un desplazamiento cero en
otra página. Repetir una consulta invalida la anterior. Si una página
falla, los resultados que ya se ven se conservan para el reintento.

En escritorio la ficha usa la versión indicada o la primera estable
compatible disponible. El README es opcional, debe pertenecer a esa
versión y se limita a 512 KiB durante la descarga. El visor ofrece enlaces
para abrir las imágenes del README a petición del usuario. Los iconos de
catálogo proceden de la ruta del paquete en Open VSX.

Las pruebas cubren paginación, normalización, errores de red, respuestas
fuera de orden, recursos de otra versión y documentos demasiado grandes.
En Electron se verificaron las dos primeras páginas de la búsqueda de
Prettier y los README de las versiones 11.0.3 y 10.4.0.

## M10.6 · Panel y ficha local

El panel abre el inventario sin consultar el catálogo. **Instaladas** y
**Open VSX** mantienen separadas la búsqueda local y la pública. Se admiten
`@installed`, `@enabled`, `@disabled`, `@updates` y `@builtin` desde el campo
o el menú de filtros. **Integradas** ofrece el tema Forge Dark y el
formateador de Monaco, ambos incluidos con el editor.

La ficha instalada muestra ubicación de ejecución, estado, duración,
origen del VSIX, SHA-256, contribuciones, comandos, ajustes y dependencias.
La ficha permite habilitar, deshabilitar y revertir. La confirmación de
desinstalación menciona las extensiones dependientes. Los formateadores
registrados se pueden elegir directamente. La barra muestra las secciones
que corresponden al paquete.

**Versiones y documentación** consulta Open VSX al abrirla. La instalación
usa la versión seleccionada, incluidos los canales preliminares si se elige
uno. La interfaz distingue la API de VS Code solicitada y la versión que
emula Forge. Un requisito satisfecho no garantiza todas las funciones.

La prueba de escritorio `marketplace.cjs` verifica filtros, estado,
cancelación de la desinstalación, comandos y fichas locales sin red. En un
perfil desechable con modo seguro se verificó la búsqueda pública, la
segunda página, la selección de Prettier 10.4.0, su actualización a 11.0.3 y
la reversión. El paquete incompatible 12.4.0 aparecía sin opción de instalar.

## M10.7 · Textos del paquete

Al instalar y al revertir, Forge lee los mensajes de `package.nls.json` y
superpone las traducciones disponibles de `package.nls.es.json`. Una
instalación anterior recupera estos textos en memoria al leer el inventario.
Se admiten cadenas y objetos con `message`. Los archivos son opcionales y
se limitan a 512 KiB cada uno.

Solo se sustituyen las claves completas de textos de presentación, como
títulos de comandos y descripciones de ajustes. El nombre original de un
tema sigue determinando su identificador de Monaco. Se conservan las rutas,
los identificadores, las reglas de activación y los valores de configuración.
El alcance es el [manifiesto](https://code.visualstudio.com/api/references/extension-manifest)
con el [formato de mensajes de VS Code](https://github.com/microsoft/vscode/blob/1.85.0/src/vs/platform/extensionManagement/common/extensionNls.ts).
Los mensajes de ejecución de cada extensión son independientes.

En el escritorio se comprobó la traducción de un VSIX de prueba, el respaldo
al idioma original, la selección de **Noche clara** y su persistencia al
reiniciar. Con una instalación previa de Prettier 10.4.0 se verificaron los
títulos y las 32 descripciones. Tras revertir a 11.0.3 se vieron los 33
ajustes sin claves de traducción pendientes.

## M10.8 · Actualizaciones y pausa

**Extensiones → Buscar actualizaciones** abre `@updates`. El valor inicial
es manual. El aviso al iniciar consulta hasta tres extensiones a la vez.
La opción de descarga prepara paquetes en segundo plano para el próximo
arranque. Solo se envían al catálogo identificadores con origen registrado en
Open VSX. Una extensión deshabilitada o en pausa puede comprobarse de
forma manual. El modo seguro suspende las tareas de inicio.

Cada ficha de Open VSX permite elegir el canal estable o incluir versiones
preliminares. Revertir a otra versión de Open VSX pausa la actualización
automática de ese paquete. Cambiar de canal, pausar, desinstalar o
reemplazar una extensión invalida la preparación correspondiente. El botón
de actualización manual utiliza la versión anunciada.

Solo se preparan automáticamente VSIX con firma de Open VSX, hasta ocho
archivos y 384 MiB por perfil. El editor aplica las descargas antes de abrir
la primera ventana y cargar extensiones. Vuelve a validar la versión y el
SHA-256 de partida, la plataforma, la selección de canal, la antigüedad
máxima de 14 días, los permisos de actualización, el SHA-256 de la descarga,
el manifiesto y la API. Una dependencia nueva requiere intervención manual.
Los errores se muestran en la sección de actualizaciones.

Se verificaron pausas durante la transferencia, doble comprobación,
canales, revocación, modo seguro, archivos sustituidos, enlaces y rechazo de
nuevas dependencias. Con Open VSX se preparó Prettier 11.0.3 mientras
10.4.0 seguía instalada. El siguiente inicio, en un entorno de escritorio
aislado sin red, aplicó el paquete antes de activar el host. El formato de
documento y selección funcionó y la copia de 10.4.0 quedó disponible.

## M10.9 · Perfiles locales

**Archivo → Perfiles** y el selector del panel de extensiones permiten
crear y abrir un perfil independiente. El de uso actual queda identificado
en la lista y los perfiles nuevos muestran su nombre en la barra superior.
El argumento `--profile "Edición"` abre el perfil o lo crea si falta.

La raíz predeterminada continúa en su sitio. Cada perfil adicional tiene
datos de Electron, configuración, extensiones, actualizaciones y decisiones
de confianza propios. El nombre visible se normaliza y se guarda en un
marcador. El directorio se deriva de un identificador estable. Se ignoran
carpetas enlazadas y marcadores incompletos. Cada perfil inicia su propio
proceso y obtiene su propio bloqueo de instancia. Al abrir uno que ya está
en uso, Forge enfoca la ventana. Se conserva `--disable-extensions` al
abrir otros perfiles desde una sesión iniciada con esa opción.

Se comprobaron la creación desde la interfaz, duplicados, almacenamiento
persistente después de recargar y dos procesos simultáneos con el binario
Linux. La sesión predeterminada conservó dos extensiones y la carpeta de
confianza. La nueva empezó sin extensiones y en modo restringido. La
prueba de cambio entre ventanas comprobó el título y la persistencia de
valores distintos de `localStorage`. Los perfiles separan preferencias
de un mismo usuario del sistema. Comparten acceso a los archivos del
equipo y al servicio de llavero. No se importan ni eliminan perfiles.

## M10.10 · Recomendaciones de proyecto

El filtro `@recommended` muestra los motivos de cada sugerencia y permite
ocultarla en el perfil. Lee dos archivos JSONC opcionales de hasta 64 KiB
y comprueba nombres conocidos de configuración de Prettier y ESLint. Se
deduplican los identificadores y se aplican todas las exclusiones antes de
limitar el resultado a 100. No se recorre el árbol ni se ejecutan scripts
del proyecto. Una solicitud debe corresponder a la ventana y a la carpeta
local de confianza antes y después de la lectura.

Se comprobaron enlaces, documentos demasiado grandes o dañados, exclusiones
y mayúsculas. La prueba de escritorio sin red cubre la apertura local,
ocultar y restaurar tras recargar, consulta explícita de una ficha pública
y revocación de la confianza. No hay lectura de espacios multirraíz ni SSH.

## M10.11 · Diagnóstico y recuperación

El panel combina el manifiesto instalado, la ubicación elegida, las
activaciones y las observaciones de la sesión. Las llamadas notificadas
a API ausentes se cuentan por extensión y versión. Se comprueban dueño
y generación. La vista enumera hasta 64 API por extensión, cuenta el
excedente y mantiene datos para un máximo de 256 extensiones. La ausencia
de avisos no certifica compatibilidad.

El diagnóstico separa la carga de contribuciones de la experiencia real.
Las solicitudes al host se agrupan por extensión, versión y área de una
lista fija. El resumen distingue activación, respuesta, incidencias y
fallos. Una operación completada podría devolver un resultado vacío.
Las cancelaciones y los procesos no disponibles no se suman como fallos
de operación. El recuento se reinicia al cambiar de generación. Las API
faltantes y los tiempos de espera se conservan en la sesión de la versión.
No se registran los argumentos, los resultados ni los nombres de comandos.

El panel consulta la CPU y la memoria residente del proceso local de
extensiones cada dos segundos mientras está abierto. La primera lectura
de CPU necesita una segunda muestra del mismo proceso. La gráfica conserva
30 puntos. Los datos no incluyen servidores de lenguaje externos, procesos
remotos ni workers y no se reparten entre extensiones. El informe global
incluye la última muestra disponible, sin PID. El de cada extensión contiene
sus contadores y veredicto. El historial en disco no guarda estas métricas.

Se conservan en memoria 200 líneas de hasta 768 caracteres. Se ocultan
algunos patrones sensibles, sin garantía de detectar todos. El renderer
pide el registro solo mientras consulta el panel. Los eventos comunes
del proceso llevan únicamente cambios de estado. El historial en disco
retiene los últimos 32 incidentes con fecha, tipo y generación. Guarda el
identificador y la versión solo para un proceso individual. El JSON de
exportación utiliza campos seleccionados y contadores, sin textos de log,
disparadores, datos del proyecto ni nombres dinámicos de funciones.

En Linux se abrió el diálogo nativo de guardado y se verificó el archivo de
una sola extensión con permisos 0600. `tests/smoke/health.cjs` provoca
fallos del proceso real, comprueba el freno tras tres reinicios, entra al
modo seguro, deshabilita el paquete problemático y vuelve a activar una
extensión sana. La prueba comprueba el registro de API ausente y el borrado
del historial. Se comprobó también la persistencia de los cuatro incidentes
al cerrar y volver a abrir la aplicación con el mismo perfil.

## M10.12 · Pruebas de carga y entradas generadas

El lector JSONC trata cada comentario como separación, acepta retornos de
carro y marca de orden de bytes y rechaza comentarios de bloque truncados
y comas solas. Los dos extremos de RPC comprueban generación, método y
propietario cuando está presente. Se acotan solicitudes y registros. El
control de tiempos y el de registros tienen módulos propios en
`infrastructure/hosts/`.

La [guía de pruebas](./extensions-security-and-testing.md) explica cómo
repetir los casos generados y los límites del canal. La suite incluye
secuencias de respuestas en orden inverso, consumidores ocupados, cierre
del canal, cargas simultáneas y recuperación tras la saturación.

## M10.13 · Evidencia reproducible

Las pruebas de contratos emiten resultados JSON y Markdown por área a
partir de los eventos de `node:test`. Se comprueba que cada archivo de
la selección produjo resultados. El ejecutable lleva la huella de sus
fuentes y de la configuración de compilación. Se rechaza una compilación
que ya no corresponde al proyecto. Una segunda huella incluye las pruebas
y evita combinar informes de revisiones distintas.

La [matriz generada](./extensions-test-results.md) incorpora observaciones
del proceso de extensiones durante la recuperación. La
[matriz de GitHub](./extensions-security-and-testing.md) se puede ejecutar
bajo demanda. La ejecución local se verificó en Linux x64. No se ha
verificado el resto de plataformas con sus respectivos equipos.

## M10.14 · Extensiones por ventana

Cada ventana tiene su propio proceso de extensiones, sus registros de
comandos, sus documentos sin guardar, sus vistas y sus permisos de ejecución
remota. Las notificaciones y las solicitudes de consentimiento se entregan
en la ventana que las originó, incluso cuando otra tiene el foco. Cerrar
una ventana libera su proceso y la última espera el cierre de los anteriores.

El perfil mantiene las versiones instaladas, las decisiones locales de
confianza, el historial acotado de incidentes, los temas y el modo seguro.
Las ventanas vuelven a calcular los permisos heredados cuando cambia la
confianza de una carpeta superior. Una autorización SSH se limita a la
ventana y a la versión del paquete aprobada en esa sesión.

La prueba `tests/smoke/windows.cjs` abre dos ventanas y usa una misma
extensión en proyectos distintos. Comprueba el contenido pendiente, las
preguntas, los reinicios independientes, la confianza heredada, los cambios
de inventario, el modo seguro y el cierre de la ventana secundaria.

## M10.15 · Activación conjunta y recuperación de perfiles anteriores

En Forge Code 1.1.0, Live Server consultaba una extensión opcional durante
el arranque. La llamada a `vscode.extensions.getExtension` fallaba y una
promesa sin manejador terminaba el proceso compartido. Tras tres reinicios,
el supervisor detenía el proceso para evitar un bucle.

Desde 1.1.1 cada proceso expone un directorio de los paquetes admitidos en
su generación. Una consulta por un paquete ausente devuelve `undefined`.
Si está disponible se puede inspeccionar su manifiesto, activarlo y obtener
sus exportaciones. El directorio detecta ciclos de activación. El proceso
local registra las promesas rechazadas que puede atribuir a una extensión
sin incluir el texto del error. Los fallos internos sin propietario siguen
llegando al supervisor.

El proceso Node local reconoce archivos `.mjs` y `.js` bajo
`"type": "module"`. El compilador de TypeScript incluido en Forge genera
declaraciones System en memoria. Un grafo independiente por activación
enlaza los módulos antes de ejecutarlos y conserva enlaces vivos, ciclos
sencillos, reexportaciones, `import.meta`, importaciones dinámicas y
`await` de nivel superior. El módulo `vscode` se identifica por la ruta
del importador, también desde dependencias. CommonJS usa su cargador normal.

Los módulos locales y los paquetes del grafo se resuelven dentro de la
ruta real de la extensión. Se permiten 8 MiB por fuente, 32 MiB en total,
768 entradas y 96 niveles de dependencias estáticas. Una importación
dinámica explícita mediante ruta absoluta o URL de archivo puede usar el
cargador nativo para código de la carpeta local de confianza. Así funcionan
los formateadores que eligen su versión desde el proyecto. Este mecanismo
no aísla Node. No se promete equivalencia con todas las condiciones de
resolución de Node, ciclos asíncronos complejos ni cargadores personalizados.
El host web y SSH usan sus propios cargadores.

Las pruebas de `tests/extensions/local-modules.test.cjs` cubren dos
propietarios, una dependencia con exportaciones condicionales, enlaces,
rutas fuera de la carpeta, reintentos, ciclos y actualizaciones de variables.
La aplicación empaquetada activó un paquete de tres archivos con una
espera de nivel superior y volvió a formatear y deshacer con Prettier 12.4.0.

El lector admite los directorios antiguos por identificador y los actuales
por versión. Comprueba la ruta real, el identificador y la versión. Si
coinciden también las entradas de ejecución, recupera los comandos y valores
predeterminados ausentes de contribuciones declaradas en el inventario. Se
mantienen las decisiones de confianza y la política de instalación.

La prueba `tests/smoke/activation.cjs` activa dos paquetes, consulta uno
ausente, introduce un rechazo asíncrono y comprueba que el host conserva su
generación. También verifica los eventos del Explorador y de pestañas, la
protección del texto sin guardar y las variables de las terminales nuevas
antes y después de deshabilitar una extensión. La [prueba con cinco paquetes](./extensions-public-corpus.md#activación-conjunta-en-un-perfil-anterior)
complementa estos casos con la aplicación empaquetada.
