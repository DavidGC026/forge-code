# Workspaces remotos (SSH)

Forge Code abre carpetas remotas con direcciones `ssh://`. El editor
resuelve cada operación en el equipo seleccionado. También puedes ejecutar
extensiones junto al proyecto con [autorización por versión](./extensions-phase9-progress.md).

La historia del modal está en
[remote-ssh-modal.md](./remote-ssh-modal.md). Este doc es el contrato
del motor.

## URI

```
ssh://<user@host>/<path>
```

El destino se codifica con `encodeURIComponent` y la ruta con `encodeURI`. `~` y `~/…`
se expanden en el remoto a `$HOME`. Parser y builder viven en
`electron/extensions/domain/ssh-workspace.ts`.

Una dirección completa sería `ssh://david%40devbox/home/david/proj`.

## Qué sí funciona

| Capacidad | Cómo |
| --- | --- |
| Conectar / navegar carpetas | IPC `remote:connect`, `remote:browse` — listan directorios por SSH |
| Leer / escribir / crear / borrar / renombrar | Las APIs `fs:*` ramifican: si el path es `ssh://`, corren comandos remotos (`cat`, `find`, `mkdir`, `rm`, …) |
| Imágenes | `readImageDataUrl` también va por SSH |
| Terminal | `ssh -t <target> 'cd <path> && exec $SHELL'` sobre `node-pty` |
| Explorador | El árbol, las pestañas y la selección comparten la dirección de cada recurso |
| Extensiones Node | El proceso remoto recibe solo el paquete autorizado y opera en la carpeta del servidor |

Hace falta un `ssh` que ya autentique (agente, llave, `~/.ssh/config`).
Forge Code no pide contraseña interactiva.

## Qué no funciona (y no está escondido en la UI)

| Hueco | Por qué |
| --- | --- |
| Watcher (`chokidar`) | `fs:watch` no-op en remoto; el árbol no se refresca solo |
| Settings de extensión workspace | `.forge/settings.json` es local; el scope workspace se apaga |
| Tools del agente nativo | `agent-tools.ts` usa `fs` de Node sobre un path local |
| Git / SCM | `git.ts` necesita un cwd real |
| LSP nativo | `typescript-language-server` no ve el árbol remoto |

## Permisos de extensiones

Las carpetas SSH se abren en modo restringido. En **Extensiones** puedes
**Confiar durante esta sesión** y, por separado, **Permitir por SSH** una
versión de una extensión. Se requiere que OpenSSH reconozca la clave del
equipo y que el servidor tenga Node.js 18 o posterior. Cada autorización
se puede retirar. Consulta [el alcance y las pruebas](./extensions-phase9-progress.md).

## UI

`TitleBar` y `ExplorerPanel` abren el modal (`remoteSlice` +
`RemoteSSHModal`). Primero se valida el host, después se elige la
carpeta (filtro local o path escrito). Errores en línea; nada de
`prompt()` / `alert()`.

## Selección de extensiones por perfil

Tras confiar en la carpeta SSH, abre **Extensiones → Selección SSH**.
Puedes elegir versiones instaladas en el perfil y los valores de tabulación,
sangría y fin de línea que recibirá el servidor. Guardar esta selección
no concede permisos. Para activarla, revisa la lista, pulsa **Aplicar a
esta sesión** y confirma cada paquete. Al volver a conectar hay que
cargar la selección y autorizarla de nuevo. Véanse los
[límites de la transferencia y del proceso](./extensions-phase9-progress.md).
