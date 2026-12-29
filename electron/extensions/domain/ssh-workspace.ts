/** A destination is a single OpenSSH argument. Options, ports and proxy
 * commands belong in the user's SSH config, never in a workspace URI. */
export function sshTarget(value: string) {
  if (typeof value !== 'string' || !value || value.length > 512 || /[\s\x00-\x1f\x7f/\\]/.test(value) ||
      !/^(?:[\w.+][\w.+-]*@)?(?:[\w][\w.-]*|[\da-fA-F:]*:[\da-fA-F:.]+(?:%[\w.-]+)?)$/.test(value)) {
    throw new Error('Usa un destino SSH válido, por ejemplo usuario@servidor o un alias de configuración.');
  }
  return value;
}

export function parseRemoteWorkspaceUri(uri: string) {
  const parts = typeof uri === 'string' && /^ssh:\/\/([^/]+)(\/[\s\S]*)$/.exec(uri);
  if (!parts) throw new Error('La dirección SSH debe incluir equipo y carpeta.');
  const target = sshTarget(decodeURIComponent(parts[1]));
  const path = decodeURI(parts[2]);
  if (path.includes('\0')) throw new Error('Ruta SSH inválida.');
  return { target, path };
}

export function buildRemoteWorkspaceUri(target: string, path: string) {
  if (!path.startsWith('/') || path.includes('\0')) throw new Error('Se requiere la ruta absoluta remota.');
  return 'ssh://' + encodeURIComponent(sshTarget(target)) + encodeURI(path);
}

/** The SSH file picker supplies an absolute, physical folder via pwd -P.
 * Do not grant trust to aliases of a folder or deceptive path labels. */
export function eligibleRemoteFolder(workspace: string): boolean {
  try {
    const { target, path } = parseRemoteWorkspaceUri(workspace);
    return path.length <= 4096 && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(path) &&
      (path === '/' || path.slice(1).split('/').every(part => !!part && part !== '.' && part !== '..')) &&
      buildRemoteWorkspaceUri(target, path) === workspace;
  } catch { return false; }
}
