# Tienda de extensiones

Abre **Extensiones** en la barra de herramientas. Forge instala archivos
VSIX y paquetes de [Open VSX](https://open-vsx.org/). El
[informe de compatibilidad](./extensions-compatibility.md) detalla el
alcance de las API. La [verificación de la tienda](./extensions-phase10-progress.md)
explica los límites de descarga y las pruebas con paquetes reales.

## Organizar perfiles

Desde **Archivo → Perfiles** o **Administrar perfiles** en Extensiones,
escribe un nombre, pulsa **Crear perfil** y después **Abrir**. Cada perfil
guarda su inventario, temas, ajustes y decisiones de confianza. Los nuevos
empiezan vacíos. El perfil predeterminado conserva los datos anteriores.
Puedes tener varios abiertos. Al elegir uno que ya está abierto, su ventana
pasa al frente. También puedes iniciar Forge con `--profile "Trabajo"`.
Se admiten hasta 64 perfiles locales adicionales por directorio de datos.

## Buscar y abrir una ficha

**Instaladas** muestra el inventario local y funciona sin conexión. El
buscador admite varias palabras, ignora mayúsculas y acentos y busca en
el identificador, nombre, descripción y categorías. El icono de filtro
también permite elegir estos grupos.

| Filtro | Contenido |
| --- | --- |
| `@installed` | Extensiones instaladas |
| `@enabled` | Habilitadas, incluso si necesitan confianza para activarse |
| `@disabled` | Deshabilitadas |
| `@updates` | Actualizaciones, preferencias, avisos y descargas pendientes |
| `@recommended` | Sugerencias del proyecto y su origen |
| `@builtin` | Tema y formateador incluidos con Forge |
| `@market` | Consulta pública en Open VSX |

Elige el nombre de una extensión para abrir su ficha. **Resumen** identifica
el paquete, la versión activa, el proceso elegido para ejecutarla y los
motivos de bloqueo. Las contribuciones del manifiesto se muestran por
separado del resultado de activación. En **Comandos** aparecen los atajos y
menús disponibles. **Configuración** permite editar los ajustes publicados.

El icono de paleta abre los temas de color, archivos y acciones. Cuando una
extensión ha registrado un formateador puedes elegirlo en la ficha o en
**Preferencias**. Los accesos a agentes de terminal se identifican por el
comando que se va a lanzar. Consulta [IA y agentes](./ai-and-agents.md).

## Recomendar extensiones al equipo

En una carpeta local de confianza, pulsa la bombilla o usa `@recommended`.
La lista muestra las recomendaciones de `.vscode/extensions.json` y
`.forge/extensions.json`. Ambos admiten comentarios y comas finales.

```json
{
  "recommendations": ["esbenp.prettier-vscode"],
  "unwantedRecommendations": ["dbaeumer.vscode-eslint"]
}
```

Forge también reconoce archivos de configuración de Prettier y ESLint en
la raíz sin ejecutarlos. Las exclusiones de cualquiera de los dos archivos
tienen prioridad. Para ocultar una sugerencia solo en tu perfil usa el
botón del ojo. **Mostrar ocultas** permite recuperarla. Después de editar
el proyecto usa **Volver a leer recomendaciones**.

Las extensiones instaladas abren su ficha local. El enlace **Ver en Open VSX**
consulta el identificador elegido. La lista se prepara sin enviar datos a la
tienda y sin instalar paquetes.

## Diagnosticar una extensión

Pulsa **Ver diagnóstico** en Extensiones o **Diagnóstico y registros** en la
ficha de una instalada. Busca por identificador o API y usa **Solo con
avisos**. El resumen muestra el proceso y sus fallos. Al elegir un paquete
puedes ver el tiempo de activación, las contribuciones pendientes y las
llamadas que Forge detectó a funciones sin implementar.

**Exportar todo** o **Exportar extensión** genera un archivo JSON nuevo
con las versiones, identificadores y métricas. Revísalo si hay extensiones
privadas. Los registros de sesión se muestran solo en el equipo.
**Borrar historial** elimina los fallos almacenados, los registros y los
contadores del perfil actual. Conserva el estado de activación en vivo.

Si el proceso se detuvo tras varios reinicios, pulsa **Entrar en modo
seguro**, deshabilita la extensión que quieras descartar y elige **Salir y
reiniciar el proceso**. También puedes iniciar Forge con
`--disable-extensions`. En ese caso necesitas volver a abrirlo sin la
opción para permitir la ejecución.

## Instalar

- El botón **VSIX** acepta un archivo local `.vsix` o `.zip`. Los paquetes
  privados y los que carecen de origen conocido quedan fuera de las
  comprobaciones públicas de actualizaciones.
- **Open VSX** envía la búsqueda al catálogo. **Ver más** trae la siguiente
  página. Se recuperan 24 resultados por página y se conservan los
  resultados previos si falla la red.
- **Versiones y documentación** permite consultar una versión y sus
  requisitos. El botón de instalación directa elige la versión estable
  compatible con la plataforma y con la API que emula Forge. Seleccionar
  una versión preliminar requiere una acción explícita.
- Las dependencias obligatorias se resuelven antes de activar el paquete.
  Las extensiones de un paquete opcional se intentan por separado.
  La ficha enlaza a las dependencias y a los elementos del paquete.
- El instalador coteja el identificador, la versión y la huella. Si Open
  VSX proporciona comprobantes, Forge verifica el SHA-256 y la firma del
  archivo. La ficha distingue la firma del registro del indicador de editor
  verificado. Revisa el origen de cualquier extensión que vaya a ejecutar
  código en una carpeta de confianza.

Los proyectos SSH requieren autorización de sesión para la carpeta y
permiso específico para ejecutar cada paquete en el servidor. Consulta
[entornos de ejecución](./extensions-phase9-progress.md).

## Actualizar y revertir

Pulsa **Buscar actualizaciones** para comprobar las versiones de Open VSX.
Hay tres opciones para los próximos inicios del editor.

| Ajuste | Comportamiento |
| --- | --- |
| Comprobar manualmente | Valor inicial. Solo se consulta el catálogo al solicitarlo |
| Avisar si hay versiones nuevas | Forge muestra la cantidad disponible en Extensiones |
| Descargar para el reinicio | Descarga paquetes firmados y los vuelve a validar al próximo inicio antes de arrancar el host |

El selector de canal de cada ficha permite incluir preliminares. La pausa
individual y la general cancelan las descargas preparadas correspondientes.
La comprobación manual sigue disponible. El modo seguro suspende la
preparación y aplicación automáticas. Las extensiones deshabilitadas se
excluyen del trabajo en segundo plano.

**Volver a** intercambia la instalación actual y la copia anterior. Cuando
la versión recuperada procede de Open VSX se pausa su actualización
automática. Desmarca la pausa en la ficha para reanudarla. **Desinstalar**
pide confirmación y muestra las extensiones que dependen de esa instalación.

## Implementación y pruebas

| Responsabilidad | Código |
| --- | --- |
| Catálogo, adaptador HTTP y verificación | `electron/extensions/infrastructure/open-vsx-catalog.ts` y `open-vsx/` |
| Preparación, dependencias y reversión | `electron/extensions/application/install-extension-*.ts` y `rollback-extension.ts` |
| Comprobación y descarga para el reinicio | `application/extension-updates.ts`, `infrastructure/update-store.ts` |
| Estado del panel | `src/store/slices/{extension,marketplace,update}Slice.ts` |
| Vistas | `src/components/ExtensionsPanel.tsx`, `ExtensionDetailView.tsx` y `Extensions/` |

Las pruebas unitarias de catálogo no necesitan acceso a Internet. Con
la aplicación empaquetada en Linux se puede ejecutar
`node tests/smoke/marketplace.cjs` para probar la interfaz con un perfil
temporal y resolución de nombres desactivada. La
[prueba con Open VSX](./extensions-public-corpus.md) usa paquetes fijados
por versión y huella.
