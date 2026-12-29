# Fixtures de runtime del Extension Host

Extensiones **reales** (CommonJS, sin dependencias) que el `ExtensionRuntime`
carga en `tests/extensions/extension-runtime.test.cjs`. Cubren los cuatro
resultados que el modelo de fallos del diseño §6 distingue:

| Fixture | Qué ejercita |
| --- | --- |
| `healthy` | `require('vscode')`, `context.subscriptions`, exports, `deactivate()` |
| `throwing` | excepción en `activate` tras registrar un disposable |
| `unsupported` | uso de una API que Forge todavía no implementa |
| `silent` | `main` válido sin `activate` exportado (extensión declarativa) |
| `escaping` | `main` que apunta fuera del directorio instalado |
| `commanding` | `commands.registerCommand`, comando que lanza y comando sin `dispose` |
| `messaging` | `window.showInformationMessage` y `workspace.getConfiguration` |
| `helloworld` | el ejemplo oficial de VS Code, sin adaptar: criterio de salida del Milestone 3 |
| `filesystem` | `workspace.fs`, workspace folders y la política de rutas (Milestone 4.0) |
| `documents` | `workspace.textDocuments` y los cuatro eventos de documento (4.1) |
| `editors` | `window.activeTextEditor`, selección y sus eventos (4.2) |
| `watching` | Watchers, cancelación y búsquedas (4.4) |
| `language` | Diagnósticos, formato de documento y selección, formato al escribir, sugerencias, hover cancelable, firmas, acciones rápidas, CodeLens, cambio de nombre con F2 y navegación entre `origen.txt` y `definición final.txt`. `detalles.txt` muestra pistas, colores, enlaces y edición vinculada |
| `save` | Apertura de una pestaña secundaria, edición y guardado |
| `semantic` | Lenguaje Mirador por nombre exacto, patrón o sufijo. Gramática TextMate, activación implícita, tokens completos, incrementales y por rango y tema heredado |
| `secrets` | Persistencia y eventos de secretos con datos sintéticos (4.6) |
| `status` | Contador con argumentos privados del host, mensaje temporal y estado por lenguaje |
| `workbench` | Selección, validación, salida, progreso y permisos de portapapeles (4.5) |
| `editing` | `WorkspaceEdit` multiarchivo y ediciones solapadas rechazadas (4.3) |

## Fixtures maliciosas de runtime (gate de seguridad §9)

Extensiones hostiles a propósito. No comprueban que Forge las impida hacer
daño *dentro* de su proceso —el modelo de VS Code tampoco lo hace: el host
tiene Node completo— sino que **el daño no sale de ahí**: el resto de
extensiones, el proceso main y la ventana sobreviven, y lo ocurrido queda
diagnosticado.

| Fixture | Ataque | Contención esperada |
| --- | --- | --- |
| `hanging` | `activate` que nunca devuelve el control | timeout por familia; el host sigue sirviendo al resto |
| `crasher` | `process.exit` durante la activación | muere la generación, no Forge; reinicio con backoff |
| `log-storm` | miles de líneas de log seguidas | recorte por extensión y ventana, sin silenciar a las demás |
| `hijacker` | registra un id de comando que ya es de otra extensión | rechazado: el dueño original conserva el comando |

Ninguna se descarga: el documento de seguridad prohíbe depender de un
registro externo, así que viven en el repo con su versión fijada.
