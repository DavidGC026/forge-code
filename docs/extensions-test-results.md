# Resultados de pruebas de Forge Code

Generado con `pnpm test:report`. Las dos ejecuciones corresponden a la misma huella de código y pruebas.
Los conteos reflejan casos automatizados. Para consultar el alcance y las limitaciones de cada API,
revisa la [matriz de compatibilidad](./extensions-compatibility.md).

Los contratos SSH incluyen un transporte de prueba. La sesión con OpenSSH se documenta
por separado en el [progreso del entorno remoto](./extensions-phase9-progress.md).

Contratos aprobados · 921 de 921.
Grupos de escritorio aprobados · 24 de 24.

## all · linux x64 · Node 26.15.0

**Ejecución correcta**

Forge Code 1.2.0 · API objetivo 1.85.0 · 2027-01-02

| Área | Aprobadas | Fallidas o canceladas | Omitidas o pendientes |
| --- | ---: | ---: | ---: |
| Confianza y permisos | 46 | 0 | 0 |
| Configuración y documentos | 151 | 0 | 0 |
| Editor y empaquetado | 102 | 0 | 0 |
| Entradas generadas | 3 | 0 | 0 |
| Lenguajes y diagnósticos | 68 | 0 | 0 |
| Proceso y comunicación | 204 | 0 | 0 |
| SSH | 22 | 0 | 0 |
| Terminal, tareas, pruebas y depuración | 74 | 0 | 0 |
| Tienda y paquetes | 79 | 0 | 0 |
| Vistas web, editores y cuadernos | 36 | 0 | 0 |
| Vistas y acciones | 103 | 0 | 0 |
| Worker y documentos virtuales | 33 | 0 | 0 |

Huella del código y las pruebas · `9bbc93afcaa783be482169068a287e965cbe7b8eaa1a2f0a4eba1936b046db91`


## desktop · linux x64 · Node 26.15.0

**Ejecución correcta**

Forge Code 1.2.0 · API objetivo 1.85.0 · 2027-01-02

| Área | Aprobadas | Fallidas o canceladas | Omitidas o pendientes |
| --- | ---: | ---: | ---: |
| Activación y compatibilidad de módulos | 1 | 0 | 0 |
| Controles de entrada persistentes | 1 | 0 | 0 |
| Submenús y acciones sobre archivos | 1 | 0 | 0 |
| Ajustes por lenguaje | 1 | 0 | 0 |
| Símbolos de proyecto y jerarquías | 1 | 0 | 0 |
| Extensiones en dos ventanas | 1 | 0 | 0 |
| Lenguaje TypeScript | 1 | 0 | 0 |
| Validación JSON | 1 | 0 | 0 |
| Tareas de proyecto | 1 | 0 | 0 |
| Cobertura de pruebas | 1 | 0 | 0 |
| Editor dividido | 1 | 0 | 0 |
| Puntos de interrupción y sesiones de depuración | 1 | 0 | 0 |
| Tareas antes y después de depurar | 1 | 0 | 0 |
| Conjuntos y sesiones hijas de depuración | 1 | 0 | 0 |
| Tareas, pruebas y depuración | 1 | 0 | 0 |
| Vistas web | 1 | 0 | 0 |
| Restauración de paneles | 1 | 0 | 0 |
| Editores personalizados | 1 | 0 | 0 |
| Cuadernos | 1 | 0 | 0 |
| Web Worker | 1 | 0 | 0 |
| Carpetas virtuales | 1 | 0 | 0 |
| Documentos virtuales | 1 | 0 | 0 |
| Tienda y perfiles | 1 | 0 | 0 |
| Diagnóstico y recuperación | 1 | 0 | 0 |

### Observaciones del proceso real

- Incidentes del proceso compartido durante la prueba de recuperación · 4
- Tiempo de activación de `forge-tests.status` después de la recuperación · 6 ms
- Llamadas de `forge-tests.unsupported` detectadas a `vscode.window.registerTerminalLinkProvider` · 1

Huella del código y las pruebas · `9bbc93afcaa783be482169068a287e965cbe7b8eaa1a2f0a4eba1936b046db91`
