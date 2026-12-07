import type { CfcCapabilities } from '../client/model/capabilities';
import type { ChangedFiles } from '../client/model/options';
import type { ContextRequest } from '../context/generator';
import { ContextScopes, type SelectedItem } from '../context/scope';
import { filtersOf, type CfcSettings } from '../settings/settings';

/** What the user asks a document of. */
export interface ContextSpec {
  /** The files and folders that are selected. */
  readonly items: readonly SelectedItem[];
  /** Only what has changed, of the whole root the selection belongs to. */
  readonly changes?: ChangedFiles;
}

/** What became of a {@link ContextSpec}. */
export type RequestResolution =
  | { readonly kind: 'resolved'; readonly request: ContextRequest; readonly budgetApplied: boolean }
  /** Nothing that cfc could read is selected. */
  | { readonly kind: 'nothing_selected' }
  /** The selection belongs to several roots. */
  | { readonly kind: 'several_roots'; readonly roots: readonly string[] }
  /** The changed files were asked for, and the cfc in use cannot tell them. */
  | { readonly kind: 'changes_unsupported' };

/**
 * Turns what the user asks for into a request for the generator: the root is chosen (which looks
 * for the repository on disk), and what the settings say of every run is added: the layout, the
 * patterns that are always ignored, and the budget of tokens, for a cfc that keeps one.
 */
export class ContextRequestResolver {
  constructor(private readonly scopes: ContextScopes = new ContextScopes()) {}

  async resolve(
    spec: ContextSpec,
    workspaceFolders: readonly string[],
    settings: CfcSettings,
    capabilities: CfcCapabilities,
  ): Promise<RequestResolution> {
    if (spec.changes && !capabilities.changed) return { kind: 'changes_unsupported' };
    const resolution = spec.changes
      ? await this.scopes.ofRootOf(spec.items, workspaceFolders)
      : await this.scopes.ofSelection(spec.items, workspaceFolders);
    switch (resolution.kind) {
      case 'empty':
        return { kind: 'nothing_selected' };
      case 'several_roots':
        return resolution;
      case 'resolved': {
        // A cfc that keeps no budget is not asked to: the setting then waits for one that does, and the user is told.
        const budgetApplied = settings.tokenBudget === undefined || capabilities.tokenBudget;
        return {
          kind: 'resolved',
          budgetApplied,
          request: {
            scope: resolution.scope,
            filters: filtersOf(settings),
            alwaysIgnore: settings.alwaysIgnore,
            changed: spec.changes,
            tokenBudget: capabilities.tokenBudget ? settings.tokenBudget : undefined,
          },
        };
      }
    }
  }
}
