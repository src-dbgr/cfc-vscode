import { CfcCapabilities } from './capabilities';
import type { CfcError } from './errors';

/** Why the content of a file is not in the document. `other` is a reason this extension does not know. */
export const SKIP_REASONS = [
  'binary',
  'too_large',
  'unreadable',
  'directory',
  'link_out_of_project',
  'special_file',
  'vcs_metadata',
  'ignored',
  'over_budget',
  'deleted',
] as const;

export type SkipReason = (typeof SKIP_REASONS)[number] | 'other';

export function skipReasonOf(wireReason: string): SkipReason {
  return (SKIP_REASONS as readonly string[]).includes(wireReason) ? (wireReason as SkipReason) : 'other';
}

export interface Skipped {
  readonly reason: SkipReason;
  /** The reason as cfc wrote it, also where {@link reason} is `other`. */
  readonly wireReason: string;
  /** Only for `too_large`: the size of the file in bytes. */
  readonly size?: number;
  /** Only for `unreadable`: what the system said. */
  readonly message?: string;
}

/** What became of a file in a run of the changed files, as git tells it (`added`, `modified`, …). */
export interface FileChange {
  /** As cfc wrote it; kinds may be added within a schema version. */
  readonly kind: string;
  /** Only for a renamed file: the path it had, from the root with `/` between the names. */
  readonly from?: string;
}

/** A file that passed the filters, in a plan or in the report of a run. */
export interface FileEntry {
  /** Absolute; `undefined` if the name is not valid Unicode. */
  readonly path?: string;
  /** From the root with `/` between the names: what {@link CfcOptions.files} takes. */
  readonly relativePath?: string;
  /** The path the document shows; always text. */
  readonly displayPath: string;
  /** Bytes on disk; `undefined` if not known. */
  readonly size?: number;
  /** Whether the document has a block for the file (with its content, or a marker if {@link skipped} is set). */
  readonly inDocument: boolean;
  readonly skipped?: Skipped;
  /** What became of the file; only in a run of the changed files. */
  readonly change?: FileChange;
}

export interface TokenCount {
  readonly encoding: string;
  readonly count: number;
}

/** What a warning is about, as its `kind` tells it. `other` is a kind this extension does not know. */
export const WARNING_KINDS = ['output_in_project', 'ignored_from_above'] as const;

export type WarningKind = (typeof WARNING_KINDS)[number] | 'other';

export function warningKindOf(wireKind: string): WarningKind {
  return (WARNING_KINDS as readonly string[]).includes(wireKind) ? (wireKind as WarningKind) : 'other';
}

/** Something a run did, or found, that its caller may not expect. */
export interface CfcWarning {
  readonly kind: WarningKind;
  readonly wireKind: string;
  /** One sentence for a person, as cfc worded it. */
  readonly message: string;
  readonly path?: string;
}

export interface ConcatResult {
  readonly root: string;
  readonly format: string;
  /** The file the document was written to. */
  readonly output?: string;
  /** The size of the document in bytes. */
  readonly bytes: number;
  /** Only if the tokens were counted. */
  readonly tokens?: TokenCount;
  readonly embeddedCount: number;
  readonly skippedCount: number;
  /** The files that passed the filters, as far as the {@link FileFilter} of the run kept them. */
  readonly files: readonly FileEntry[];
  readonly warnings: readonly CfcWarning[];
  /** The document; only if it was asked for in the result. */
  readonly document?: string;
  /** The budget of tokens the document was fitted into. */
  readonly tokenBudget?: number;
  /** How many files were left out because they did not fit the budget: of all files, whatever the filter kept. */
  readonly overBudgetCount: number;
  /** How many of the changed files were deleted and so have no content: of all files, whatever the filter kept. */
  readonly deletedCount: number;
}

export interface PlanResult {
  readonly root: string;
  readonly format: string;
  /** What the document would weigh. */
  readonly estimatedBytes: number;
  /** The sum of the sizes of the selected files. */
  readonly totalBytes: number;
  readonly selectedCount: number;
  readonly leftOutCount: number;
  readonly files: readonly FileEntry[];
  readonly warnings: readonly CfcWarning[];
  /** Only for a plan with a budget, which reads the files as the run would. */
  readonly tokens?: TokenCount;
  readonly tokenBudget?: number;
  readonly overBudgetCount: number;
}

/** What a cfc is and can do, as `cfc version --json` tells. */
export interface VersionInfo {
  readonly schemaVersion: number;
  readonly version: string;
  readonly commands: readonly string[];
  readonly formats: readonly string[];
  readonly tokenEncodings: readonly string[];
  readonly features: readonly string[];
}

export function capabilitiesOf(version: VersionInfo): CfcCapabilities {
  return new CfcCapabilities(version.features);
}

/** A line of `--progress`. */
export type ProgressEvent =
  | { readonly event: 'scan'; readonly entries: number; readonly path?: string }
  /** The files are read and fitted into a budget of tokens, between the scan and the files of the document. */
  | { readonly event: 'fit'; readonly offered: number; readonly total: number; readonly taken: number }
  | {
      readonly event: 'file';
      readonly index: number;
      readonly total: number;
      readonly displayPath: string;
      /** The size of the document so far. */
      readonly bytes: number;
      /** The `skipped.reason` if the document does not hold the content of the file. */
      readonly skippedReason?: string;
      /**
       * The run is one that comes before the run that writes (it only tells what the document would
       * hold): how far it is says nothing about how far the whole is.
       */
      readonly preliminary?: boolean;
    }
  | { readonly event: 'warning'; readonly warning: CfcWarning }
  | { readonly event: 'cancelling' }
  | { readonly event: 'error'; readonly error: CfcError };

export type ProgressListener = (event: ProgressEvent) => void;
