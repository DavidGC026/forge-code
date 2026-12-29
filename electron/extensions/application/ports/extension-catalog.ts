import type { CatalogChoice, PackageSource } from '../../domain/catalog';

/** The installation plan pins a release before fetching dependencies. */
export interface CatalogExtensionMetadata {
  id: string;
  version: string;
  extensionDependencies: string[];
  extensionPack: string[];
}

export type CatalogDownload = {
  file: string;
  sha256: string;
  source: PackageSource;
};

export interface ExtensionCatalog {
  latestMetadata(extensionId: string, choice?: CatalogChoice): Promise<CatalogExtensionMetadata>;
  /** The caller removes the private temporary file after installation. */
  downloadVsix(metadata: CatalogExtensionMetadata): Promise<CatalogDownload>;
}
