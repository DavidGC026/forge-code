import { webcrypto } from 'node:crypto';
import type { DocumentRegistry } from './document-registry';
import type { WorkspaceEdit } from './vscode-api/workspace-edit';
import { applyTextEdits } from '../extensions/domain/text-edits';
import type { RenameSource } from '../extensions/domain/providers';

type Request = (method: string, payload: unknown, extensionId: string) => Promise<unknown>;
type Payload = ReturnType<WorkspaceEdit['serialize']> & { rename?: RenameSource };

/** A document read by openTextDocument can have a host instance without
 * a renderer tab. Its version is local to the host. Bind edits to the
 * contents actually read and update that same instance on successful I/O. */
export async function submitEdit(docs: DocumentRegistry, owner: string, payload: Payload, request: Request) {
  const cached = new Map<string, { version: number; content: string }>();
  const files = await Promise.all(payload.files.map(async file => {
    if (file.version !== null || docs.openVersion(file.uri) !== null) return file;
    const doc = docs.get(file.uri);
    if (!doc) return file;
    const current = doc.getText();
    const result = applyTextEdits(current, file.edits);
    if (result.ok) cached.set(file.uri, { version: doc.version, content: result.content });
    const digest = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(current));
    const expectedHash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    return { ...file, expectedHash };
  }));
  const answer = await request('workspace.applyEdit', { ...payload, files }, owner) as
    { applied?: unknown; files?: string[]; reason?: unknown } | null;
  const written = new Set(Array.isArray(answer?.files) ? answer.files : []);
  for (const [uri, change] of cached) {
    if (!written.has(uri) || docs.openVersion(uri) !== null || docs.get(uri)?.version !== change.version) continue;
    docs.save(uri, { version: change.version + 1, content: change.content, isDirty: false });
  }
  return answer;
}
