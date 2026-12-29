# Integración con la interfaz de Forge

## 6.0 — Barra de estado

`window.createStatusBarItem` admite ambas firmas, prioridad, alineación,
nombre, texto, iconos, ayuda, etiqueta accesible, comandos y visibilidad.
La interfaz aplica los colores de advertencia y error, además de los
colores hexadecimales de texto. Las descripciones Markdown se muestran
como texto en la ayuda. Los cambios de una misma tarea se agrupan.

`window.setStatusBarMessage` apila mensajes por extensión y restaura
el anterior al desechar el último, agotar el tiempo o terminar una promesa.
`languages.createLanguageStatusItem` compara su selector con el editor
activo. Indica cuándo hay trabajo en curso y si hay avisos o errores.

El host retiene los objetos del comando, incluso argumentos con métodos.
Un clic solo devuelve el identificador interno y la revisión mostrada.
Un elemento oculto, reemplazado o perteneciente a un host anterior ya no
puede disparar un comando. Al salir, Forge espera el cierre del host con
el plazo del protocolo. Una extensión que no responde se termina al vencerlo.

En Linux se instaló el VSIX de `tests/fixtures/extensions/host/status` en un
perfil temporal. El clic en **Revisar** cambió el contador e hizo aparecer un
mensaje temporal. **Texto simple** se ocultó al abrir TypeScript. Desactivar
la extensión retiró también el contador. Otra prueba verificó que una
extensión que demora 350 ms en `deactivate` alcanzó a guardar su estado.
La [prueba con Prettier](./extensions-public-corpus.md) también ejercitó los
indicadores con un paquete externo.

## 6.1 — Proveedores de árboles

El lector conserva `views` y `viewsContainers` junto con el resto del
manifiesto. El evento `onView` se infiere para vistas de extensiones con
`main`. El catálogo de árboles se construye con las extensiones admitidas
por la carpeta y el modo de inicio actuales. Si dos extensiones declaran
el mismo identificador, la primera conserva el control.

`window.createTreeView` y `window.registerTreeDataProvider` reciben
proveedores con `getChildren`, `getTreeItem`, `onDidChangeTreeData` y
resolución diferida de comandos. El host guarda cada elemento original,
incluidos los argumentos no serializables. Admite títulos, descripción,
mensaje, insignia y eventos de visibilidad, selección, expansión y casillas.
Un aviso de cambio invalida el árbol completo y las operaciones en curso.

Cada ventana solo puede solicitar acciones sobre identificadores que haya
recibido en la revisión vigente. Si se cierra o recarga, pierde el acceso.
Los límites por vista son 500 hijos por rama, 4096 elementos y 24 niveles.
El host comparte la lectura de ramas entre ventanas y procesa grupos de
hasta 12 elementos. Las pruebas de `tests/extensions/trees.test.cjs`
cubren dos ventanas, objetos circulares, un árbol de 50 000 elementos,
cambios de generación y cancelación durante la resolución de un comando.
