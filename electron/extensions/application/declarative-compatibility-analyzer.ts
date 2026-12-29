import type {
  ExtensionCompatibilityAnalyzer,
  LoadedContributionCounts,
} from './ports/extension-compatibility-analyzer';
import type {
  ExtensionCompatibilityBlocker,
  ExtensionCompatibilityReport,
} from '../domain/extension-dto';
import type { InstalledExtensionRecord } from '../domain/extension-manifest';
import type { InstalledExtensionPayload } from '../domain/extension-dto';

type DeclarativeFamily = keyof LoadedContributionCounts;

const DECLARATIVE_FAMILIES: DeclarativeFamily[] = [
  'themes',
  'snippets',
  'languages',
  'iconThemes', 'productIconThemes', 'icons',
  'configuration',
  'configurationDefaults',
  'commands',
  'keybindings',
  'grammars',
  'semanticTokenScopes',
  'menus',
  'views', 'viewsContainers', 'taskDefinitions', 'problemPatterns', 'problemMatchers', 'debuggers', 'customEditors', 'notebooks', 'notebookRenderer', 'jsonValidation', 'authentication',
];

function isDeclarativeFamily(key: string): key is DeclarativeFamily {
  return (DECLARATIVE_FAMILIES as string[]).includes(key);
}

/** Reports only contributions that Forge loaded and can currently activate. */
export class DeclarativeCompatibilityAnalyzer implements ExtensionCompatibilityAnalyzer {
  analyze(
    extension: InstalledExtensionRecord,
    loaded: LoadedContributionCounts,
  ): ExtensionCompatibilityReport {
    const declared: LoadedContributionCounts = {
      themes: extension.themes.length,
      snippets: extension.snippets.length,
      languages: extension.languages.length,
      iconThemes: extension.iconThemes.length,
      productIconThemes: extension.productIconThemes?.length ?? 0,
      icons: extension.icons?.length ?? 0,
      configuration: extension.configuration.length,
      configurationDefaults: Object.keys(extension.configurationDefaults).length,
      commands: extension.commands.length,
      keybindings: extension.keybindings.length,
      grammars: extension.grammars.length,
      semanticTokenScopes: extension.semanticTokenScopes?.length ?? 0,
      menus: extension.menus.length,
      taskDefinitions: extension.taskDefinitions?.length ?? 0,
      problemPatterns: extension.problemPatterns?.length ?? 0,
      problemMatchers: extension.problemMatchers?.length ?? 0,
      debuggers: extension.debuggers?.length ?? 0,
      customEditors: extension.customEditors?.length ?? 0,
      notebooks: extension.notebooks?.length ?? 0,
      notebookRenderer: extension.notebookRenderer?.length ?? 0,
      jsonValidation: extension.jsonValidation?.length ?? 0,
      authentication: extension.authentication?.length ?? 0,
      views: extension.views?.length ?? 0,
      viewsContainers: extension.viewsContainers?.length ?? 0,
    };

    const supportedContributions: string[] = [];
    const pendingContributions: string[] = [];
    const blockers: ExtensionCompatibilityBlocker[] = [];

    for (const key of extension.contributes) {
      if (key === 'submenus') {
        const available = loaded.menus > 0 && extension.menus.some(item => item.trail?.length);
        (available ? supportedContributions : pendingContributions).push(key);
        continue;
      }
      if (!isDeclarativeFamily(key)) {
        pendingContributions.push(key);
        blockers.push({ kind: 'unsupported-contribution', contribution: key });
        continue;
      }
      if (loaded[key] > 0) {
        supportedContributions.push(key);
      } else {
        pendingContributions.push(key);
      }
      if (loaded[key] < declared[key]) {
        blockers.push({
          kind: 'contribution-load-failed',
          contribution: key,
          declared: declared[key],
          loaded: loaded[key],
        });
      }
    }

    // Activation events describe when executable code should load; without a
    // Node or browser entrypoint there is no runtime code to host.
    const entryPoints = [
      ...(extension.main ? [extension.main] : []),
      ...(extension.browser ? [extension.browser] : []),
    ];
    if (entryPoints.length > 0) {
      blockers.push({ kind: 'requires-extension-host', entryPoints });
    }

    const level: ExtensionCompatibilityReport['level'] =
      supportedContributions.length === 0
        ? 'none'
        : pendingContributions.length === 0 && entryPoints.length === 0
          ? 'full'
          : 'partial';

    return { level, supportedContributions, pendingContributions, blockers };
  }
}

/** Bridges the rich report back to the legacy `supported` IPC field. */
export function toLegacySupported(
  report: ExtensionCompatibilityReport,
): InstalledExtensionPayload['supported'] {
  return {
    declarative: report.supportedContributions,
    requiresExtensionHost: report.blockers.some((b) => b.kind === 'requires-extension-host'),
  };
}
