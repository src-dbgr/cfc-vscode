/**
 * What a cfc can do beyond the first version of its interface, as the `features` of
 * `cfc version --json` name it. This is the one place that knows the names; the rest of the
 * extension asks for an ability.
 */
export const Feature = {
  FILES_FROM: 'files_from',
  PROGRESS: 'progress',
  INCLUDE_DOCUMENT: 'include_document',
  DIRECTORIES_IN_FILES: 'directories_in_files',
  TREE_SELECTION: 'tree_selection',
  IGNORE_FILES_ABOVE: 'ignore_files_above',
  CHANGED: 'changed',
  TOKEN_BUDGET: 'token_budget',
  KEEP_TO_PROJECT: 'keep_to_project',
} as const;

/**
 * What the extension cannot do without; a cfc that lacks one of these is refused.
 *
 * - `files_from`, `progress`, `include_document`: what every invocation relies on.
 * - `directories_in_files`: selected folders are handed to cfc as they are, in one run.
 * - `tree_selection`: a selection gets the tree of what is embedded, not that of its root.
 * - `ignore_files_above`: the root of a run is the workspace folder, and the ignore files of the
 *   repository above it apply all the same.
 *
 * The last three came with cfc 0.7.0, which is why that is the oldest cfc the extension runs
 * ({@link MINIMUM_VERSION}). There is no fallback for an older one: the bundled cfc is newer, and
 * a fallback would be logic of cfc's rebuilt here.
 */
export const REQUIRED_FEATURES: readonly string[] = [
  Feature.FILES_FROM,
  Feature.PROGRESS,
  Feature.INCLUDE_DOCUMENT,
  Feature.DIRECTORIES_IN_FILES,
  Feature.TREE_SELECTION,
  Feature.IGNORE_FILES_ABOVE,
];

/** The oldest cfc that has every one of {@link REQUIRED_FEATURES}. Named in messages; the features decide. */
export const MINIMUM_VERSION = '0.7.0';

/** The cfc that first has `changed` and `token_budget`. Named in messages; the features decide. */
export const CHANGES_AND_BUDGET_VERSION = '0.8.0';

export class CfcCapabilities {
  readonly features: ReadonlySet<string>;

  constructor(features: Iterable<string>) {
    this.features = new Set(features);
  }

  /** Those of {@link REQUIRED_FEATURES} this cfc lacks, sorted. */
  get missingRequired(): string[] {
    return REQUIRED_FEATURES.filter((feature) => !this.features.has(feature)).sort();
  }

  /**
   * `--changed`, with `--since` and `--diff`: a run of the files git tells as changed, which says
   * what became of each (`change`). Without it there is no such run.
   */
  get changed(): boolean {
    return this.features.has(Feature.CHANGED);
  }

  /**
   * `--token-budget`: a document of the files that fit into a number of tokens; what does not fit
   * is reported as `over_budget`. Without it a document holds every file that is selected.
   */
  get tokenBudget(): boolean {
    return this.features.has(Feature.TOKEN_BUDGET);
  }

  /**
   * `--keep-to-project`: a run reads nothing outside of its root, also not through a symbolic link
   * that leads out of it. Without it cfc reads a link to a file wherever it leads.
   *
   * No released cfc has it yet: the name of the feature and of the option are those the option is
   * being built under, and are confirmed when it is released.
   */
  get keepToProject(): boolean {
    return this.features.has(Feature.KEEP_TO_PROJECT);
  }
}

/**
 * Compares two versions of cfc (`0.8.0`, `0.10.1`; a suffix such as `-rc.1` is ignored).
 *
 * @returns a negative number, zero or a positive one; `undefined` if either is no version
 */
export function compareVersions(a: string, b: string): number | undefined {
  const parse = (text: string): number[] | undefined => {
    const match = /^(\d+)\.(\d+)\.(\d+)/.exec(text.trim());
    return match ? match.slice(1).map(Number) : undefined;
  };
  const left = parse(a);
  const right = parse(b);
  if (!left || !right) return undefined;
  for (let index = 0; index < 3; index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}
