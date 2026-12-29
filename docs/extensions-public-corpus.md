# Pruebas con extensiones de Open VSX

Los paquetes de esta tabla se descargaron con versión fija. Se comprobó
el SHA-256 publicado y se verificaron el manifiesto y la firma del archivo
completo con [node-ovsx-sign](https://www.npmjs.com/package/node-ovsx-sign)
y la clave pública indicada por Open VSX. Las pruebas usan perfiles
temporales en Linux x64, una carpeta de confianza de prueba, la aplicación
empaquetada, un servidor X privado y una sesión aislada con Bubblewrap
sin red ni acceso al directorio personal. Los VSIX se instalan sin modificar.
La firma del registro acredita el paquete distribuido. Cada extensión
sigue ejecutando código de terceros.

| Paquete | SHA-256 |
|---|---|
| [esbenp.prettier-vscode 10.4.0](https://open-vsx.org/api/esbenp/prettier-vscode/10.4.0) | `3dbeb3383ff4a367a020a24e70431932fc5e91f6b8276dc91e8ed9cc0aeb085a` |
| [dbaeumer.vscode-eslint 2.4.4](https://open-vsx.org/api/dbaeumer/vscode-eslint/2.4.4) | `87c1a2f900132fc38b08eeaadcbcb8d1d935a87b217c78716892e1c5f06f63c0` |

## Prettier 10.4.0

La activación de inicio registró los proveedores de documento y rango.
En una carpeta con `.prettierrc.json` igual a
`{"singleQuote":true,"tabWidth":2}`, se abrió un archivo JavaScript con
`const x={a:"uno",b:2}`. Formatear la selección de la línea y formatear el
documento produjeron por separado `const x = { a: 'uno', b: 2 };`.
Deshacer restauró la entrada en ambos casos. Se confirmó en **Salida**
el uso del archivo de configuración, el parser Babel y la finalización
del formato. El indicador de Prettier abrió su canal al hacer clic.
Elegir **Integrado** conservó las comillas dobles y omitió el punto y
coma. Elegir **Prettier** recuperó el resultado de la extensión y
la elección se mantuvo tras un reinicio.

## ESLint 2.4.4

La prueba inicial llegó al cargador y detectó clases ausentes de la API
de lenguaje. El arranque por sí solo no acredita que se haya ejecutado el
servidor ni que llegue un diagnóstico a **Problemas**.
