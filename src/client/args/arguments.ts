import type { CfcCommand, CfcOptions } from '../model/options';

/** A command line of cfc (without the executable) and what goes to its standard input. */
export interface CfcInvocation {
  readonly args: readonly string[];
  readonly stdin?: Buffer;
}

/** The commands and options of cfc (`docs/cli.md`). Nothing else in the extension names one. */
const Cli = {
  CONCAT: 'concat',
  PLAN: 'plan',
  VERSION: 'version',
  JSON: '--json',
  PROGRESS: '--progress',
  INCLUDE_DOCUMENT: '--include-document',
  OUTPUT: '--output',
  TOKENS: '--tokens',
  MAX_OUTPUT: '--max-output',
  FORMAT: '--format',
  IGNORE: '--ignore',
  NO_IGNORE_FILES: '--no-ignore-files',
  NO_TREE: '--no-tree',
  TREE: '--tree',
  TREE_SELECTION: 'selection',
  CHANGED: '--changed',
  SINCE: '--since',
  DIFF: '--diff',
  TOKEN_BUDGET: '--token-budget',
  KEEP_TO_PROJECT: '--keep-to-project',
  FILES_FROM: '--files-from',
  STDIN: '-',
  NULL: '--null',
  END_OF_OPTIONS: '--',
} as const;

/**
 * Turns a typed command into the arguments of cfc: the one place that knows the names of its
 * options.
 *
 * - Every invocation asks for `--json`.
 * - An option with a value is written as `--name=value`, so that a value that begins with `-`
 *   (a pattern, a revision) is never taken for an option.
 * - The selection never becomes arguments: it goes to standard input (`--files-from=- --null`),
 *   so that a selection of any size and with any file name fits.
 * - The root follows `--`.
 *
 * The result is an array that is handed to the process as it is: there is no shell, and nothing
 * is quoted or joined.
 */
export function argumentsOf(command: CfcCommand, progress = false): CfcInvocation {
  switch (command.name) {
    case 'version':
      return { args: [Cli.VERSION, Cli.JSON] };
    case 'plan':
      return finish(start(Cli.PLAN, progress), command.options);
    case 'concat': {
      const args = start(Cli.CONCAT, progress);
      if (command.destination.kind === 'in_result') args.push(Cli.INCLUDE_DOCUMENT);
      else if (command.destination.kind === 'to_file') args.push(value(Cli.OUTPUT, command.destination.file));
      if (command.countTokens) args.push(Cli.TOKENS);
      if (command.maxOutputBytes !== undefined) args.push(value(Cli.MAX_OUTPUT, command.maxOutputBytes));
      return finish(args, command.options);
    }
  }
}

function start(name: string, progress: boolean): string[] {
  return progress ? [name, Cli.JSON, Cli.PROGRESS] : [name, Cli.JSON];
}

function value(option: string, text: string | number): string {
  return `${option}=${text}`;
}

/** Appends what `plan` and `concat` share, and the root. */
function finish(args: string[], options: CfcOptions): CfcInvocation {
  const { filters } = options;
  args.push(value(Cli.FORMAT, filters.format));
  for (const pattern of filters.ignorePatterns) args.push(value(Cli.IGNORE, pattern));
  if (!filters.respectIgnoreFiles) args.push(Cli.NO_IGNORE_FILES);
  // `--tree` and `--no-tree` exclude each other; the default scope is not written, so that it stays cfc's to choose
  // (for the changed files and for a budget it is the tree of the document).
  if (!filters.includeTree) args.push(Cli.NO_TREE);
  else if (options.treeOfSelection) args.push(value(Cli.TREE, Cli.TREE_SELECTION));
  if (options.changed) {
    args.push(Cli.CHANGED);
    if (options.changed.since !== undefined) args.push(value(Cli.SINCE, options.changed.since));
    if (options.changed.diff) args.push(Cli.DIFF);
  }
  if (options.tokenBudget !== undefined) args.push(value(Cli.TOKEN_BUDGET, options.tokenBudget));
  if (options.keepToProject) args.push(Cli.KEEP_TO_PROJECT);
  if (options.files) args.push(value(Cli.FILES_FROM, Cli.STDIN), Cli.NULL);
  args.push(Cli.END_OF_OPTIONS, options.root);
  return { args, stdin: options.files ? nulTerminated(options.files) : undefined };
}

/** The list `--files-from - --null` reads: every path ends with a NUL byte. */
function nulTerminated(files: readonly string[]): Buffer {
  return Buffer.from(files.map((file) => file + '\0').join(''), 'utf8');
}
