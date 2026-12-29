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
| [esbenp.prettier-vscode 11.0.3](https://open-vsx.org/api/esbenp/prettier-vscode/11.0.3) | `1f0c979d8b909003d907333863fc2ec4ca54d4e82de43858a0bf3aeea2e38d59` |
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

## Prettier 11.0.3

En el mismo ejercicio se verificaron ambos formatos, deshacer, la salida y
la selección entre el formateador integrado y el de la extensión. Esta
versión registra un botón general y un indicador de lenguaje con el
mismo nombre. El primero abre el canal de salida y aparece una sola vez.
El segundo se consulta en **Estado del lenguaje**.

## ESLint 2.4.4

La carpeta de prueba contiene `eslint@8.57.1` local, un archivo
`.eslintrc.json` con las reglas `no-unused-vars` y `semi` activadas como
errores y un archivo JavaScript con `const x={a:"uno",b:2}`. El canal de
la extensión confirmó la ejecución de su propio servidor en Node y la carga
de la biblioteca del proyecto. Ambos errores aparecieron en Monaco y en
**Problemas**. Al pulsar el error del punto y coma se seleccionó su rango.

Con el cursor al final de la línea, **Ctrl+.** mostró las acciones del
servidor. Confirmar **Fix this semi problem** añadió el punto y coma y
conservó el diagnóstico de la variable. Deshacer restauró el contenido
original y ambos diagnósticos. El comando `eslint.executeAutofix` también
aplicó la corrección. Deshabilitar la extensión retiró los indicadores y
marcas. Al habilitarla reaparecieron sin tener que reabrir el archivo.

La prueba cubre estas dos reglas en una carpeta local de confianza.
No acredita todos los servidores que usan el protocolo LSP.

## Validación de configuraciones sin conexión

Se volvieron a abrir los perfiles con los tres paquetes de la tabla.
Cada uno recuperó sus tres reglas de `jsonValidation` sin reinstalarse.
Con Prettier se probaron `.prettierrc`, `.prettierrc.json` y la clave
`prettier` de `package.json`. Monaco marcó `"printWidth": "abc"` y
aceptó `"printWidth": 80`. Para ESLint se probaron `.eslintrc`,
`.eslintrc.json` y `eslintConfig` en `package.json`. El valor
`"extends": 42` produjo un aviso y `"extends": "eslint:recommended"`
pasó la validación. Se consultó el servicio JSON con modelos temporales,
sin editar los archivos de configuración de la prueba de formato.

## Activación conjunta en un perfil anterior

El 29 de diciembre de 2026 se probó el contenido de la AppImage 1.1.1 en
Linux x64 con copias de cinco paquetes ya instalados. Se usaron una carpeta
de prueba y un perfil temporal con el formato del inventario anterior,
sin credenciales ni conexión a servicios externos. La prueba usó una
interfaz de red local aislada para consultar Live Server.

| Extensión | Versión | Resultado observado |
| --- | --- | --- |
| Live Server | 5.7.10 | Arrancó el servidor sin abrir el navegador, devolvió el contenido de prueba con HTTP 200 y se detuvo desde su comando |
| Prettier | 12.4.0 | Cargó el módulo ES, formateó un documento JavaScript y permitió deshacer el cambio |
| Material Icon Theme | 5.36.1 | Se activó junto con los demás paquetes |
| Language Support for Java de Red Hat | 1.56.2026071508 | Se activó al notificar el lenguaje Java. La prueba posterior cubre el [servidor estándar](#java-en-modo-estándar) |
| Claude Code | 2.1.207 | Se activó y configuró el entorno de terminal. La [prueba posterior del panel](#claude-code-en-el-panel) cubre una conversación autenticada |

Las cinco extensiones quedaron activas en la primera generación sin
reinicios ni llamadas a API faltantes registradas durante el recorrido.
Prettier 12.4.0 y Claude Code 2.1.207 declaran respectivamente
`^1.101.0` y `^1.94.0` en `engines.vscode`. Esta prueba de perfiles
anteriores mantiene el objetivo de Forge en 1.85.0 y los filtros para
instalaciones nuevas. La verificación de firmas de la tabla inicial
se refiere únicamente a los tres VSIX de Open VSX allí enumerados.

## Java en modo estándar

El 29 de diciembre de 2026 se abrió la versión 1.56.2026071508 de
`redhat.java` en la aplicación empaquetada para Linux x64. Se usaron perfiles
temporales, un proyecto de un solo archivo, una red aislada y el servidor
JDT LS en modo `Standard`. La extensión procedía de un perfil anterior.
La prueba se repitió con OpenJDK 21 y el OpenJDK 27 del sistema.

```java
public class Prueba {
    public String saludo() { return "Forge"; }
    void ejemplo() { int dato = "texto"; saludo(); }
}
```

- El estado llegó a **Java: Ready** sin reinicios. El servidor detectó la
  asignación de `String` a `int` y ofreció cambiar el tipo de `dato`.
- La ayuda y el completado reconocieron `saludo`. La definición apuntó a la
  segunda línea. El esquema incluyó los dos métodos y la búsqueda de proyecto
  encontró `Prueba`. En llamadas entrantes apareció `ejemplo()`.
- Tras escribir `1` en vez de `"texto"` y guardar, se verificó el archivo en
  disco y desapareció el error. Quedó el aviso esperado de variable sin uso.

El JDK 27 rechazaba `AllowArchivingWithJavaAgent` antes de iniciar el servidor.
Solo en carpetas locales de confianza, cuando se identifica ese JDK y el
valor de `java.jdt.ls.appcds.enabled` procede del valor inicial `auto` del
manifiesto, Forge usa `off` como valor predeterminado. Se consulta el archivo
`release` del JDK sin lanzar procesos. Tienen prioridad los ajustes explícitos.
La repetición sin configurar la ruta del JDK ni AppCDS completó las mismas
comprobaciones. La etiqueta de nivel de lenguaje de esta versión de la
extensión mostró JavaSE-26 con el proceso de JDK 27.

No se probaron importaciones Gradle o Maven. Una solicitud del módulo de
telemetría al directorio global de otro componente se denegó por la política
de almacenamiento y produjo una advertencia. El servidor siguió operativo.

## Claude Code en el panel

El 29 de diciembre de 2026 se probó la extensión 2.1.207 con la CLI
2.1.358 en la aplicación empaquetada para Linux x64. Se usaron dos
recorridos separados en una pantalla y un perfil temporales.

1. El ejecutable del paquete era ARM64 y carecía de permiso de ejecución.
   En una carpeta local de confianza, sin ajustes de Claude, el lanzador
   incluido en Forge eligió la instalación nativa x64 del usuario. El
   panel mostró el inicio de sesión en un entorno sin credenciales.
2. Con la cuenta ya autenticada en la CLI se abrió el mismo panel en un
   perfil nuevo y una carpeta vacía. Un lanzador de prueba temporal conectó
   la entrada y salida de la extensión con la CLI oficial. Solo permitió una
   consulta fija, sin herramientas, MCP, hooks ni historial de sesión.
   Se escribió el mensaje en el panel, se pulsó Intro y se verificó la
   respuesta `FORGE_OK` en el resultado de la CLI y en la conversación
   visible. La extensión no recibió acceso al directorio personal. No se
   probó un alta de cuenta ni la autorización OAuth desde el navegador.

La selección automática utiliza el ajuste `claudeCode.claudeProcessWrapper`
solo como valor predeterminado. Respeta valores explícitos, incluido el
texto vacío. Busca la instalación nativa de Linux x64 o ARM64 en
`~/.local/bin/claude` y verifica permisos, propietario y arquitectura sin
ejecutarla. No cambia el paquete ni guarda una ruta en los ajustes. Una
fuente incrustada que la política del propio panel bloquea puede usar
la tipografía de reserva. El caso automatizado en
`tests/extensions/claude-defaults.test.cjs` no necesita cuenta ni hace
consultas al proveedor.
