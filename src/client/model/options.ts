import type { ConcatResult, FileEntry, PlanResult, VersionInfo } from './results';

/** The layouts of a document, as `--format` names them, with the ending of a file of each. */
export const FORMATS = {
  plain: { fileExtension: 'txt' },
  markdown: { fileExtension: 'md' },
  xml: { fileExtension: 'xml' },
} as const;

export type CfcFormat = keyof typeof FORMATS;

export function isFormat(value: unknown): value is CfcFormat {
  return typeof value === 'string' && Object.hasOwn(FORMATS, value);
}

/**
 * The filters and the layout of a document: what a user chooses apart from where the document is
 * taken from. This is the one definition of these options; {@link CfcOptions} carries one to cfc.
 */
export interface CfcFilters {
  readonly format: CfcFormat;
  /** Ignore what these patterns match (gitignore syntax): not embedded, not in the tree. */
  readonly ignorePatterns: readonly string[];
  /** Whether `.gitignore` and `.ignore` files are respected. */
  readonly respectIgnoreFiles: boolean;
  readonly includeTree: boolean;
}

export const DEFAULT_FILTERS: CfcFilters = {
  format: 'plain',
  ignorePatterns: [],
  respectIgnoreFiles: true,
  includeTree: true,
};

/**
 * The files git tells as changed (`--changed`): what differs from the last commit in the working
 * tree, staged or not, and the files git has not been told about and does not ignore.
 */
export interface ChangedFiles {
  /**
   * Tell the changes from this revision (a branch, a tag, a commit) instead of the last commit:
   * from where the history of the working tree left it. `undefined` is the last commit.
   */
  readonly since?: string;
  /** Show how the files have changed as well, as a unified diff in the document. */
  readonly diff: boolean;
}

/**
 * What a run of cfc is made of: the project, the selection, and the filters and layout. `plan` and
 * `concat` take the same one, so that a plan is the plan of exactly that run.
 */
export interface CfcOptions {
  /** The directory of the project (`ROOT`), absolute. */
  readonly root: string;
  /**
   * Embed only what these paths name, files and directories: paths relative to {@link root} with
   * `/` between their names. `undefined` is no restriction; an empty list selects nothing. Handed
   * over on standard input, never as arguments.
   */
  readonly files?: readonly string[];
  readonly filters: CfcFilters;
  /** Show in the directory tree only what is selected, not the whole of {@link root}. */
  readonly treeOfSelection: boolean;
  /** Embed only the files that have changed. Only for a cfc that can (`changed`). */
  readonly changed?: ChangedFiles;
  /** Make the document of the files that fit into this many tokens. Only for a cfc that can (`token_budget`). */
  readonly tokenBudget?: number;
  /** Read nothing outside of {@link root}, also not through a link. Only for a cfc that can (`keep_to_project`). */
  readonly keepToProject?: boolean;
}

/** Where the document of a `concat` goes. */
export type ConcatDestination =
  /** Nowhere: the run is a complete one and tells how large the document is and what it holds. */
  | { readonly kind: 'measure' }
  /** Into the result (`document`); the document is held in memory. */
  | { readonly kind: 'in_result' }
  /** Into a file, which is replaced only by a complete document. */
  | { readonly kind: 'to_file'; readonly file: string };

/** A command of cfc with everything it needs. */
export type CfcCommand =
  | {
      readonly name: 'concat';
      readonly options: CfcOptions;
      readonly destination: ConcatDestination;
      readonly countTokens: boolean;
      /** Give up if the document would be larger than this many bytes. */
      readonly maxOutputBytes?: number;
    }
  | { readonly name: 'plan'; readonly options: CfcOptions }
  | { readonly name: 'version' };

export type ConcatCommand = Extract<CfcCommand, { name: 'concat' }>;
export type PlanCommand = Extract<CfcCommand, { name: 'plan' }>;
export type VersionCommand = Extract<CfcCommand, { name: 'version' }>;

/** The result a command yields. */
export type ResultOf<C extends CfcCommand> = C extends ConcatCommand
  ? ConcatResult
  : C extends PlanCommand
    ? PlanResult
    : VersionInfo;

/**
 * Which of the files a result lists are kept. A project may have hundreds of thousands of files; a
 * caller keeps the ones it is going to use. The counts of a result are those of cfc and do not
 * depend on it.
 */
export type FileFilter = (file: FileEntry) => boolean;

/** Keeps the first `limit` files that `wanted` accepts. A new one for every run: it counts. */
export function firstFiles(limit: number, wanted: FileFilter = () => true): FileFilter {
  let kept = 0;
  return (file) => kept < limit && wanted(file) && ++kept > 0;
}
