# Seguridad y estrategia de pruebas de extensiones

Este documento define los bloqueadores que deben cumplirse antes de ejecutar el
`main` o `browser` de una extensión de terceros.

## 1. Modelo de amenazas

Activos a proteger:

- Archivos del usuario y workspaces.
- Credenciales, tokens y secret storage.
- Procesos, terminales, red y clipboard.
- Integridad del editor y disponibilidad de la sesión.
- Datos de otras extensiones.

Amenazas principales:

- VSIX malicioso: zip-slip, symlinks, zip bomb y manifest patológico.
- Supply chain: descarga alterada, publisher confundible o update comprometido.
- Código Node con acceso al sistema del usuario.
- Workspace malicioso que induce ejecución mediante settings/tasks/debug.
- Webview con XSS, navegación externa o acceso excesivo a recursos locales.
- RPC flooding, payloads gigantes, objetos remotos filtrados y deadlocks.
- Extensión defectuosa: loop de CPU, memory leak, crash loop o provider colgado.

## 2. Límites de confianza

| Límite | Confianza |
| --- | --- |
| Renderer Forge | Código propio; no recibe objetos ejecutables de extensiones |
| Electron main/broker | Privilegiado; valida identidad, schemas y políticas |
| Node Extension Host | Código no confiable para estabilidad; no es sandbox completo |
| Web Extension Host | Aislado por Web Worker, sin Node; sigue sujeto a cuotas/política |
| Webview | Contenido no confiable, CSP estricta y message schema |
| Workspace | No confiable hasta decisión explícita de Workspace Trust |
| Catálogo/VSIX | Entrada no confiable hasta descargar, validar y registrar |

## 3. Workspace Trust

Forge tendrá Trusted y Restricted Mode. En Restricted Mode:

- No se ejecutan tasks, debug, terminal commands ni procesos inducidos por el
  workspace.
- Se respetan `capabilities.untrustedWorkspaces` y restricted configurations.
- Contribuciones puramente declarativas seguras pueden continuar.
- El command handler vuelve a verificar trust; ocultar el menú no es suficiente.

Referencia: [Workspace Trust Extension Guide](https://code.visualstudio.com/api/extension-guides/workspace-trust).

Estado: implementado en el Milestone 3.0 —estado por workspace persistido,
Restricted Mode por defecto (carpetas nuevas y workspaces remotos incluidos)
y política de activación basada en `capabilities.untrustedWorkspaces`. Ver
[extensions-phase3-trust.md](./extensions-phase3-trust.md).

## 4. Controles de package/install

- Límite de bytes descargados, descomprimidos, número de entries y ratio.
- Canonicalización de paths, rechazo de escapes y política de symlinks.
- Staging en filesystem local y commit atómico.
- Hash SHA-256 y provenance persistidos.
- Validación estricta de ID/version/entrypoint y schema tolerante hacia campos
  desconocidos.
- Rollback si falla extracción, análisis, registry o activación inicial.
- No ejecutar scripts npm de instalación.

Estado: desde Milestone 3.0, la extracción rechaza entradas que escapan del
paquete, entradas symlink y manifiestos cuya identidad (`name`/`publisher`)
no puede usarse como segmento de ruta; el install por marketplace verifica
además el identificador y la versión antes de activar la instalación. El
[Milestone 10](./extensions-phase10-progress.md) cubre también fallos de persistencia.

Estado: desde Milestone 0.3, todos los readers declarativos resuelven recursos
dentro del root instalado y rechazan escapes. Los controles de
extracción/staging (límites, hash, commit atómico, zip-slip) cerraron en
el Milestone 1; el 3.0 añadió el rechazo de symlinks y de identidades
que no son segmentos de ruta seguros.

## 5. Controles de runtime

- Host separado, heartbeat, activation timeout y shutdown timeout.
- Límites de tamaño y frecuencia RPC; cancelación y backpressure.
- Circuit breaker por crash loop.
- Ownership de commands/providers/disposables.
- Secret storage aislado por extension ID.
- Logs con redacción de secretos y paths cuando se exportan.
- Safe Mode y deshabilitación desde fuera del host.

Desde 4.4, watchers y búsquedas tienen ownership en host y main. Se comprueba
que deactivate (incluso si lanza), activación fallida, stop, restart y crash
liberan timers y cancelan recorridos pendientes. Cada recorrido autoriza la
raíz y las entradas canónicas, omite symlinks y rechaza nombres de proveedor
que intenten traversal; escribir mediante enlaces colgantes o padres symlink
también se rechaza. Fallar la canonicalización no habilita un fallback a la
ruta textual. El matcher de globs usa cómputo dinámico, sin backtracking
exponencial por patrones de extensión. Los comandos de observación SSH usan
quoting y delimitación NUL, con pruebas sobre nombres adversariales.

Límites y evidencia local/SSH del incremento:
[extensions-phase4-progress.md](./extensions-phase4-progress.md). Sigue sin ser
un sandbox de Node ni una garantía frente a carreras de cambios en disco.

## 6. Webviews

- `contextIsolation`, sandbox y sin Node integration.
- CSP con nonce; sin `unsafe-eval` y sin scripts inline arbitrarios.
- Local resource roots explícitos.
- Navegación y `openExternal` mediante allowlist de schemes.
- Mensajes validados por schema, tamaño y extension owner.
- Command URIs deshabilitadas salvo opt-in seguro.

## 7. Pirámide de pruebas

### Unitarias

- Manifest normalization y engine constraints.
- JSONC, when-clause parser y context evaluation.
- Dependency graph/cycles.
- Compatibility analyzer.
- Contribution adapters y cleanup.
- RPC serialization, error mapping y cancellation.

### Contract tests

- Cada namespace del módulo `vscode` contra fixtures.
- Mismo contrato para Node local, Web y Remote host.
- DTO preload/main/renderer versionados.

### Integración

- Instalar → habilitar → activar → usar → desactivar → desinstalar.
- Host crash/restart, timeout y pérdida de IPC.
- Workspace local, remoto, trusted y restricted.
- Update/rollback con fallos inyectados.

### End-to-end

- Extensiones fixture empaquetadas como VSIX real.
- Corpus público fijado por versión.
- Interacción visible en Monaco/workbench.

### Seguridad y robustez

- Fuzzing de ZIP, manifest JSONC, theme/grammar y mensajes RPC.
- Zip bombs simuladas y payload limits.
- Traversal/symlink cases por plataforma.
- Webview CSP/XSS tests.
- Extensión con CPU loop, memory growth, crash loop y event flood.

## 8. Matriz CI

Como mínimo:

- Linux, Windows y macOS cuando haya runners disponibles.
- Arquitecturas soportadas por el empaquetado.
- Workspace local y remoto.
- Trusted/Restricted Mode.
- Host Node y Web cuando ambos existan.
- Instalación limpia, update y rollback.

Los tests que descargan extensiones públicas no deben depender de `latest`.
Usarán versión y hash fijados o un cache controlado.

## 9. Gate para habilitar Extension Host

No se ejecuta código de terceros hasta pasar:

| Requisito | Estado | Dónde |
| --- | --- | --- |
| Instalación transaccional | Cubierto | Milestone 1 ([progreso](./extensions-phase1-progress.md)) |
| Enable/disable fuera del host | Cubierto | Milestone 1 |
| Workspace Trust básico | Cubierto | Milestone 3.0 ([progreso](./extensions-phase3-trust.md)) |
| Fixtures maliciosos mínimos de **package** | Cubierto | Milestone 3.0 (`tests/fixtures/extensions/malicious/`) |
| Fixtures maliciosos mínimos de **runtime** | Cubierto | Milestone 3.5 (`hanging`, `crasher`, `log-storm`, `hijacker`) |
| RPC schema/timeout/heartbeat | Cubierto | Milestone 3.1 ([progreso](./extensions-phase3-progress.md)) |
| Crash isolation demostrado | Cubierto | Milestone 3.5 (timeout de la colgada, crash con backoff, request en vuelo rechazado) |
| Logs y reporte de activation failure | Cubierto | Milestone 3.4 (`ext:host:activation`, métricas y fallos por generación) |
| Safe Mode | Cubierto | Milestone 3.5 (`--disable-extensions` y decisión persistida, comprobado en el origen) |

### Integración real en Linux — 2026-10-31

El host real fue verificado con una fixture VSIX local: arranque, reinicio,
comandos, búsquedas, eventos de archivos y edición/guardado de un buffer.
Los escenarios hostiles de crash/timeout siguen usando transporte
simulado. Ver [la evidencia y sus límites](./verification-2026-10-31.md).

### Recuperación en escritorio Linux · 2026-12-29

La [prueba de diagnóstico](./extensions-phase10-progress.md) incluye
un cierre real de `utilityProcess` durante la activación de una extensión
controlada. La guarda contra reinicios, el modo seguro y la recuperación
del proceso se prueban en `tests/smoke/health.cjs`. La prueba de
[extensiones de navegador](./extensions-phase9-progress.md) comprueba
también la detención de un Worker que deja de responder.

### Pruebas locales de entradas y carga · 2026-12-29

La suite incluye entradas sintéticas de tamaño acotado y semilla reproducible.
Comprueba que JSONC conserva los valores, que se leen archivos ZIP almacenados
y comprimidos con sus bytes y nombres originales, que un archivo incompleto
se rechaza y que RPC distingue mensajes válidos e inválidos. Por defecto son
128 rondas por grupo. Para repetir una ejecución ampliada en Linux, después
de compilar Electron, usa:

```bash
FORGE_CHECK_SEED=41392 FORGE_CHECK_ROUNDS=10000 node --test tests/extensions/generated-inputs.test.cjs
node --test tests/extensions/rpc-broker.test.cjs
```

Se admiten de 1 a 10 000 rondas. Un fallo indica la semilla y el número
de caso. Estas comprobaciones evalúan las propiedades descritas. No cubren
todos los formatos de ZIP ni sustituyen la revisión de un paquete antes
de instalarlo.

El límite de solicitudes pendientes es 2048 por canal y dirección. Las
respuestas se cotejan por generación, número, método y propietario cuando
está indicado. Se admite un máximo de 1024 líneas por lote de registros
y 4096 caracteres por línea. Se reserva un presupuesto por propietario
para los primeros 512 emisores y uno común para emisores adicionales.
Las pruebas envían hasta 10 000 mensajes de 800 orígenes simulados, comprueban
la cuota y verifican que se admiten nuevas solicitudes después de terminar
las anteriores.

### Informes y matriz de ejecución

La API de destino se lee del código compilado. Si `FORGE_TARGET_API` está
definida y no coincide, la ejecución se rechaza. El directorio ignorado
`reports/` contiene un JSON y un resumen Markdown por grupo, plataforma,
arquitectura y versión mayor de Node. La salida omite textos de las pruebas
y no incluye rutas absolutas. El grupo completo también comprueba que
todos los archivos contribuyan resultados.

Para actualizar la [evidencia publicada](./extensions-test-results.md)
desde una instalación con escritorio en Linux, ejecuta los siguientes
comandos en la misma revisión y con la misma versión de Node.

```sh
pnpm install --frozen-lockfile
pnpm rebuild:native
pnpm typecheck
pnpm test
pnpm package
pnpm test:desktop
pnpm test:report
```

El grupo de escritorio selecciona `release/linux-unpacked/forge-code`.
También admite una ruta explícita, por ejemplo
`pnpm test:desktop "release/Forge Code-1.0.0.AppImage"`. En entornos
sin FUSE se puede usar `APPIMAGE_EXTRACT_AND_RUN=1`. La comprobación
lee el marcador que se incluye en `resources/forge-build.json`.
Los datos de cada escenario viven en un perfil temporal. La prueba de
recuperación registra métricas de dos paquetes controlados y el número
de incidentes del proceso. Una compilación antigua, un cambio de fuentes
durante la prueba o la falta de una suite impiden regenerar la tabla.

En GitHub abre **Actions → Verificar extensiones de Forge → Run workflow**.
El [flujo manual](../.github/workflows/verify-extensions.yml) usa permisos
de lectura, mantiene el catálogo fuera de las pruebas y escribe la matriz
en el resumen de cada trabajo. No publica releases. Estas filas indican
la configuración prevista. Los [resultados](./extensions-test-results.md)
identifican el equipo que produjo la evidencia disponible.

| Sistema | Arquitectura | Node | Selección |
| --- | --- | --- | --- |
| Ubuntu 22.04 | x64 | 22 | Completa, SSH y carga |
| Ubuntu 24.04 | ARM64 | 24 | Completa, SSH y carga |
| Windows 2025 | x64 | 24 | Contratos portables |
| macOS 15 | ARM64 | 24 | Contratos portables |
| Ubuntu 22.04 | x64 | 24 | Ejecutable de escritorio con Xvfb |

Los grupos SSH, portables y de carga se pueden repetir mediante
`pnpm test:remote`, `pnpm test:portable` y `pnpm test:stress`.
Se prueban el adaptador y el servidor SSH contra un transporte de prueba.
La integración con OpenSSH real se verifica por separado. La matriz
no usa claves de producción ni ejecuta VSIX públicos.
