import path from 'node:path';
import { buildRemoteWorkspaceUri, eligibleRemoteFolder, parseRemoteWorkspaceUri } from '../../../domain/ssh-workspace';
import { RpcError } from '../../../domain/rpc-protocol';
import type { Initial } from '../routed-host';

export type Data = Record<string, unknown>;
export const record = (value: unknown): Data =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Data : {};

const invalid = () => new RpcError('INVALID_PAYLOAD', 'El recurso no pertenece a esta carpeta SSH.');

/** Paths in a remote Node process are ordinary absolute POSIX paths.
 * Those in the workbench always carry the authority selected by main. */
export function resources(workspace: string) {
  if (!eligibleRemoteFolder(workspace)) throw invalid();
  const { target, path: root } = parseRemoteWorkspaceUri(workspace);
  const check = (value: unknown) => {
    if (typeof value !== 'string' || value.length > 8192 || !path.posix.isAbsolute(value) ||
        value.includes('\0') || path.posix.normalize(value) !== value ||
        (value !== root && !value.startsWith(root === '/' ? '/' : root + '/'))) throw invalid();
    return value;
  };
  const encode = (value: unknown) => buildRemoteWorkspaceUri(target, check(value));
  const decode = (value: unknown) => {
    if (typeof value !== 'string' || !value.startsWith('ssh://')) throw invalid();
    const item = parseRemoteWorkspaceUri(value);
    if (item.target !== target || encode(item.path) !== value) throw invalid();
    return item.path;
  };
  const match = (value: unknown) => {
    try { return decode(value); } catch { return null; }
  };

  function editors(value: unknown): Initial['editors'] {
    const layout = record(value);
    const editors = (Array.isArray(layout.editors) ? layout.editors : []).flatMap(item => {
      const editor = record(item);
      const uri = match(editor.uri);
      return uri ? [{ uri, selections: editor.selections, viewColumn: editor.viewColumn }] : [];
    });
    return { editors, activeUri: match(layout.activeUri) };
  }

  function files(entries: Initial['documents']) {
    return entries.flatMap(({ uri, version, content, languageId, isDirty }) => {
      const remote = match(uri);
      return remote ? [{ uri: remote, version, content, languageId, isDirty }] : [];
    });
  }
  return { encode, decode, match, target, root, editors, files };
}

// Settings may contain private local paths, account data or secrets.
// Only editor primitives in this list travel to the remote account.
export function remoteSettings(raw: unknown) {
  const input = record(raw);
  const values: Data = {};
  if (typeof input['editor.insertSpaces'] === 'boolean') values['editor.insertSpaces'] = input['editor.insertSpaces'];
  const size = input['editor.tabSize'];
  if (typeof size === 'number' && Number.isInteger(size) && size > 0 && size <= 32) values['editor.tabSize'] = size;
  const eol = input['files.eol'];
  if (eol === '\r\n' || eol === '\n' || eol === 'auto') values['files.eol'] = eol;
  return values;
}
