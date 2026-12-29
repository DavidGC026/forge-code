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
