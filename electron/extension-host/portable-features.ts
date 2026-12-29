import { HostVirtualFiles } from './virtual-fs/folders';
import type { VirtualFileEvent } from '../extensions/domain/virtual-files';
import { HostVirtualDocuments } from './virtual-documents';
import type { VirtualEvent } from '../extensions/domain/virtual-documents';
import { HostNotebooks } from './notebooks/host';
import type { NotebookRegistry } from './notebook-registry';
import type { BookEvent } from '../extensions/domain/notebook-protocol';
import { HostTesting } from './testing';
import type { TestRequest } from '../extensions/domain/testing';
import type { HostScmRequest } from '../extensions/domain/scm';
import type { FeaturePorts } from './feature-ports';
import { HostUriHandlers } from './uri-handlers';
import type { UriDelivery } from '../extensions/domain/extension-uri';
import { HostAuthentication } from './authentication';
import type { HostManageAuth } from '../extensions/domain/authentication';
import { HostScm } from './scm';

/** API shared by single-owner browser workers and Node. No process,
 * filesystem, shell or debugger imports belong in this module. */
export class PortableFeatures {
  private auth: HostAuthentication;
  private scm: HostScm;
  readonly mounts: HostVirtualFiles;
  readonly virtual: HostVirtualDocuments;
  readonly books?: HostNotebooks;
  readonly uris: HostUriHandlers;
  private testing: HostTesting;
  constructor(ports: FeaturePorts, trusted: boolean, workspace: string | null = null, _context?: unknown, registry?: NotebookRegistry) {
    this.mounts = new HostVirtualFiles(ports, trusted && !!workspace && !workspace.startsWith('ssh://'));
    this.virtual = new HostVirtualDocuments(ports);
    if (registry) this.books = new HostNotebooks(ports, registry);
    this.testing = new HostTesting(ports, trusted && !!workspace);
    this.auth = new HostAuthentication(ports);
    this.uris = new HostUriHandlers(ports);
    this.scm = new HostScm(ports);
  }

  api(owner: string) {
    return {
      notebooks: this.books ? {
        ...this.books.controllers.api(owner),
        createRendererMessaging: (id: string) => this.books!.messaging.create(owner, id),
      } : {},
      tests: this.testing.api(owner), scm: this.scm.api(owner), authentication: this.auth.api(owner),
    };
  }

  accept(owner: string, event: { name: string; payload: unknown }): unknown {
    if (event?.name === 'mounts') return this.mounts.accept(owner, event.payload as VirtualFileEvent);
    if (event?.name === 'virtual') return this.virtual.accept(owner, event.payload as VirtualEvent);
    if (event?.name === 'notebooks') return this.books?.accept(owner, event.payload as BookEvent) ?? false;
    if (event?.name === 'tests') return this.testing.accept(owner, event.payload as TestRequest);
    if (event?.name === 'auth') return this.auth.manage(owner, event.payload as HostManageAuth);
    if (event?.name === 'uri') return this.uris.accept(owner, event.payload as UriDelivery);
    if (event?.name === 'scm') return this.scm.accept(owner, event.payload as HostScmRequest);
    return false;
  }

  release(owner?: string) {
    this.mounts.release(owner);
    this.virtual.release(owner);
    this.books?.release(owner);
    this.testing.release(owner);
    this.auth.release(owner);
    this.uris.release(owner);
    this.scm.release(owner);
  }
}
