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
