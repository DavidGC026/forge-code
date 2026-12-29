# Resultados de pruebas de Forge Code

Generado con `pnpm test:report`. Las dos ejecuciones corresponden a la misma huella de código y pruebas.
Los conteos reflejan casos automatizados. Para consultar el alcance y las limitaciones de cada API,
revisa la [matriz de compatibilidad](./extensions-compatibility.md).

Los contratos SSH incluyen un transporte de prueba. La sesión con OpenSSH se documenta
por separado en el [progreso del entorno remoto](./extensions-phase9-progress.md).

Contratos aprobados · 755 de 755.
Grupos de escritorio aprobados · 9 de 9.

## all · linux x64 · Node 26.15.0

**Ejecución correcta**

Forge Code 1.0.0 · API objetivo 1.85.0 · 2026-12-29

| Área | Aprobadas | Fallidas o canceladas | Omitidas o pendientes |
| --- | ---: | ---: | ---: |
| Confianza y permisos | 46 | 0 | 0 |
| Configuración y documentos | 139 | 0 | 0 |
| Editor y empaquetado | 46 | 0 | 0 |
| Entradas generadas | 3 | 0 | 0 |
| Lenguajes y diagnósticos | 56 | 0 | 0 |
| Proceso y comunicación | 192 | 0 | 0 |
| SSH | 16 | 0 | 0 |
| Terminal, tareas, pruebas y depuración | 32 | 0 | 0 |
| Tienda y paquetes | 77 | 0 | 0 |
| Vistas web, editores y cuadernos | 34 | 0 | 0 |
| Vistas y acciones | 96 | 0 | 0 |
| Worker y documentos virtuales | 18 | 0 | 0 |

Huella del código y las pruebas · `705b0f3762002f85c82f2d3a5fdbea1dd37e1818aa175176de972cacc389e9ac`


## desktop · linux x64 · Node 26.15.0

**Ejecución correcta**

Forge Code 1.0.0 · API objetivo 1.85.0 · 2026-12-29

| Área | Aprobadas | Fallidas o canceladas | Omitidas o pendientes |
| --- | ---: | ---: | ---: |
| Tareas, pruebas y depuración | 1 | 0 | 0 |
| Vistas web | 1 | 0 | 0 |
| Restauración de paneles | 1 | 0 | 0 |
| Editores personalizados | 1 | 0 | 0 |
| Cuadernos | 1 | 0 | 0 |
| Web Worker | 1 | 0 | 0 |
| Documentos virtuales | 1 | 0 | 0 |
| Tienda y perfiles | 1 | 0 | 0 |
| Diagnóstico y recuperación | 1 | 0 | 0 |

### Observaciones del proceso real

- Incidentes del proceso compartido durante la prueba de recuperación · 4
- Tiempo de activación de `forge-tests.status` después de la recuperación · 4 ms
- Llamadas de `forge-tests.unsupported` detectadas a `vscode.window.createInputBox` · 1

Huella del código y las pruebas · `705b0f3762002f85c82f2d3a5fdbea1dd37e1818aa175176de972cacc389e9ac`
