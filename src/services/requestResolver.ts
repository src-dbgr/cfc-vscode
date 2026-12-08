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

/** What a request is resolved for. */
export interface ResolutionContext {
  /** The folders of the workspace, absolute. */
  readonly workspaceFolders: readonly string[];
  /** Whether the user has said to trust the workspace. */
  readonly trusted: boolean;
  readonly settings: CfcSettings;
  /** What the cfc in use can do. */
  readonly capabilities: CfcCapabilities;
}

/** What became of a {@link ContextSpec}. */
export type RequestResolution =
  | { readonly kind: 'resolved'; readonly request: ContextRequest; readonly budgetApplied: boolean }
  /** Nothing that cfc could read is selected. */
  | { readonly kind: 'nothing_selected' }
  /** The selection belongs to several roots. */
  | { readonly kind: 'several_roots'; readonly roots: readonly string[] }
  /** The changed files were asked for, and the cfc in use cannot tell them. */
  | { readonly kind: 'changes_unsupported' }
  /** The workspace is not trusted, and the cfc in use cannot keep a run to its project: there is no run. */
  | { readonly kind: 'cannot_keep_to_project' };

/**
 * Turns what the user asks for into a request for the generator: the root is chosen (which looks
 * for the repository on disk), and what the settings say of every run is added: the layout, the
 * patterns that are always ignored, and the budget of tokens, for a cfc that keeps one. It is also
 * the one place that decides whether a run keeps to its project, and whether there is a run at all
 * where it has to and the cfc in use cannot.
 */
export class ContextRequestResolver {
  constructor(private readonly scopes: ContextScopes = new ContextScopes()) {}

  async resolve(spec: ContextSpec, context: ResolutionContext): Promise<RequestResolution> {
    const { workspaceFolders, settings, capabilities } = context;
    // In a workspace that is not trusted a run reads nothing outside of its root: a link in a repository somebody
    // else made may lead anywhere (notes.txt -> ~/.aws/credentials). A cfc that cannot keep to its root is not run
    // there at all, as the documentation of cfc asks: it would read such a link, and does not know the option.
    const keepToProject = !context.trusted;
    if (keepToProject && !capabilities.keepToProject) return { kind: 'cannot_keep_to_project' };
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
            keepToProject: keepToProject || undefined,
          },
        };
      }
    }
  }
}
