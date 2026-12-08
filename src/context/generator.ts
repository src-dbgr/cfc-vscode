import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { CfcClient } from '../client/client';
import { CfcProtocolError } from '../client/model/errors';
import {
  firstFiles,
  type CfcFilters,
  type CfcOptions,
  type ChangedFiles,
  type ConcatDestination,
  type FileFilter,
} from '../client/model/options';
import type { CfcWarning, ConcatResult, FileEntry, ProgressListener } from '../client/model/results';
import { isWithin, relativeTo, type ContextScope } from './scope';

/** Everything that determines a document: where it is taken from and what it is made of. */
export interface ContextRequest {
  readonly scope: ContextScope;
  readonly filters: CfcFilters;
  /** Patterns that are ignored on top of those of the filters (the "always ignore" of the settings). */
  readonly alwaysIgnore: readonly string[];
  /**
   * Take only the files of the scope that have changed, as git tells them. Only for a cfc that
   * can (`changed`): whoever makes the request has asked.
   */
  readonly changed?: ChangedFiles;
  /** Fit the document into this many tokens. Only for a cfc that can (`token_budget`). */
  readonly tokenBudget?: number;
  /** Read nothing outside of the root, also not through a link. Only for a cfc that can (`keep_to_project`). */
  readonly keepToProject?: boolean;
}

export interface RunOptions {
  readonly onProgress?: ProgressListener;
  readonly signal?: AbortSignal;
}

/**
 * A document was asked for and there is no file to put into it: nothing of what was selected
 * passes the filters and the ignore files. Such a document (a header and perhaps a tree) is not
 * produced: it would replace what is on the clipboard, or an earlier file, with nothing.
 */
export class NothingToEmbedError extends Error {
  constructor(
    readonly reason: {
      /** The selected directories cfc reports as ignored: they stand for no file. As the document would show them. */
      readonly emptyDirectories: readonly string[];
      /** The ignore files above the root that hide every entry of it, if cfc says that this is why: absolute paths. */
      readonly ignoreFilesAbove: readonly string[];
      /** The budget of tokens, if there are files and not one of them fits into it. */
      readonly tokenBudget?: number;
      /** What was asked for, if the run was one of the changed files and nothing has changed. */
      readonly changed?: ChangedFiles;
    },
  ) {
    super('No file to embed');
    this.name = 'NothingToEmbedError';
  }
}

/** How many files a result holds for naming them; the counts of a result are those of all files. */
export const MAX_LISTED_FILES = 1_000;

/**
 * The use cases of the extension, in terms of cfc commands. It is the one place where a
 * {@link ContextRequest} becomes {@link CfcOptions}, so an estimate, a copy and a save of the same
 * request are runs over the same files.
 *
 * It knows no editor: it is given a client and returns results or throws the client's failures.
 */
export class ContextGenerator {
  constructor(private readonly client: Pick<CfcClient, 'concat' | 'plan'>) {}

  /**
   * About how large the document would be, in bytes: the estimate of a plan, for which no file is
   * read. `undefined` for a request with a budget of tokens: its plan would read every file a
   * second time to tell, and that is not worth an estimate.
   */
  async estimate(request: ContextRequest, signal?: AbortSignal): Promise<number | undefined> {
    if (request.tokenBudget !== undefined) return undefined;
    const plan = await this.client.plan(
      { name: 'plan', options: optionsOf(request) },
      { keep: () => false, signal },
    );
    return plan.estimatedBytes;
  }

  /**
   * The document itself, in the result. The result lists the files that were skipped.
   *
   * @param maxOutputBytes fail with `output_too_large` instead of holding a larger document in
   *   memory; `undefined` is the ceiling of the client
   * @throws NothingToEmbedError if the document would hold nothing worth having
   */
  async render(
    request: ContextRequest,
    maxOutputBytes: number | undefined,
    run: RunOptions = {},
  ): Promise<ConcatResult> {
    // Whether the document holds anything shows in the result: it is in memory and is simply not handed out.
    const result = await this.concat(request, { kind: 'in_result' }, maxOutputBytes, run);
    if (holdsNothing(request, result.embeddedCount, result.skippedCount))
      throw nothingToEmbed(request, result);
    // A run that was asked for the document and answers without one is no answer: the clipboard is not given nothing.
    if (result.document === undefined)
      throw new CfcProtocolError("The cfc output lacks the field 'document'");
    return result;
  }

  /**
   * Writes the document to a file, which is replaced only by a complete document. The result
   * lists the files that were skipped.
   *
   * A document without the content of a file is not to replace an earlier one, and cfc writes
   * whatever it is asked for. So where there is an earlier file, the run is made twice: first
   * without writing anything, which tells exactly what the document would hold (a plan cannot: a
   * file that is named and turns out to be binary, too large or unreadable is a marker in the
   * document, not content, and that shows only when it is read), then into the file. Where there is
   * none, the run is simply made, and a document that turns out to hold no file is removed again:
   * nothing was there to keep.
   *
   * So over an earlier file the files are read twice. That is the price of never replacing a
   * document by one that holds nothing; it is paid only where there is a file to keep.
   *
   * @throws NothingToEmbedError if the document would hold the content of no file; the file is then as it was before
   */
  async save(request: ContextRequest, file: string, run: RunOptions = {}): Promise<ConcatResult> {
    const replaces = await fs.access(file).then(
      () => true,
      () => false,
    );
    if (replaces) {
      const measured = await this.measure(request, file, run);
      if (holdsNothing(request, measured.embeddedCount, measured.skippedCount))
        throw nothingToEmbed(request, measured);
    }
    const result = await this.concat(request, { kind: 'to_file', file }, undefined, run);
    if (!replaces && holdsNothing(request, result.embeddedCount, result.skippedCount)) {
      await fs.rm(file, { force: true });
      throw nothingToEmbed(request, result);
    }
    return result;
  }

  /**
   * The run that is going to write `file`, made without writing: what the document would hold.
   *
   * It counts as the run that writes will: cfc leaves its output file out of the document, so
   * where that file lies in the project, this run leaves it out as well (as an ignored path, and
   * not as a file that was named), or an earlier document would count as a file of the new one.
   * It counts no tokens, which nobody is told, and its progress moves no bar.
   *
   * Between the two runs the project may change: the document that is written is that of the
   * files as they are then, which may be fewer than were counted.
   */
  private measure(request: ContextRequest, file: string, run: RunOptions): Promise<ConcatResult> {
    const { scope } = request;
    const target = path.resolve(file);
    const inProject = isWithin(scope.root, target) && target !== path.resolve(scope.root);
    const relative = relativeTo(scope.root, target);
    const without: ContextRequest = !inProject
      ? request
      : {
          ...request,
          scope:
            scope.kind === 'selection'
              ? { ...scope, files: scope.files.filter((named) => named !== relative) }
              : scope,
          alwaysIgnore: [...request.alwaysIgnore, exactly(relative)],
        };
    const { onProgress } = run;
    return this.concat(
      without,
      { kind: 'measure' },
      undefined,
      {
        ...run,
        onProgress:
          onProgress &&
          ((event) => onProgress(event.event === 'file' ? { ...event, preliminary: true } : event)),
      },
      false,
    );
  }

  private concat(
    request: ContextRequest,
    destination: ConcatDestination,
    maxOutputBytes: number | undefined,
    run: RunOptions,
    countTokens = true,
  ): Promise<ConcatResult> {
    return this.client.concat(
      { name: 'concat', options: optionsOf(request), destination, countTokens, maxOutputBytes },
      { ...run, keep: namedFiles() },
    );
  }
}

/**
 * The options of the run of a request.
 *
 * A selection is a list of paths for cfc, files and directories alike (a directory stands for the
 * files its scan lists below it), and a tree of its own: by default the tree of cfc is the tree
 * of its root, and one small file would carry the listing of a whole repository. So cfc is asked
 * to restrict the tree to what is embedded (`--tree selection`); it then need not walk the root
 * for files that are named.
 */
export function optionsOf(request: ContextRequest): CfcOptions {
  const { scope } = request;
  const filters: CfcFilters = {
    ...request.filters,
    ignorePatterns: [...new Set([...request.alwaysIgnore, ...request.filters.ignorePatterns])],
  };
  const selection = scope.kind === 'selection';
  return {
    root: scope.root,
    files: selection ? [...scope.files, ...scope.directories] : undefined,
    filters,
    treeOfSelection: selection && filters.includeTree,
    changed: request.changed,
    tokenBudget: request.tokenBudget,
    keepToProject: request.keepToProject,
  };
}

/**
 * A pattern in gitignore syntax that matches one path of the root and nothing else: anchored at
 * the root, and with the characters that mean something in a pattern taken as themselves.
 */
export function exactly(relativePath: string): string {
  return '/' + relativePath.replace(/[\\*?[\]]/g, '\\$&').replace(/ $/, '\\ ');
}

/**
 * Whether a document would hold nothing worth having. That is one without the content of any
 * file; but a document of the changed files says what has changed (its list of the changes, and
 * the diff) also where it holds no file as it is now: all that changed was deleted, or is binary,
 * or did not fit a budget. Such a document holds nothing only if nothing has changed.
 *
 * @param inDocument the files with their content in the document
 * @param leftOut the files that pass the filters and whose content is not in it
 */
function holdsNothing(request: ContextRequest, inDocument: number, leftOut: number): boolean {
  return request.changed ? inDocument + leftOut === 0 : inDocument === 0;
}

/** Nothing to embed, with what cfc says about why. */
function nothingToEmbed(
  request: ContextRequest,
  result: {
    readonly files: readonly FileEntry[];
    readonly warnings: readonly CfcWarning[];
    readonly tokenBudget?: number;
    readonly overBudgetCount: number;
  },
): NothingToEmbedError {
  return new NothingToEmbedError({
    emptyDirectories: result.files
      .filter((file) => file.skipped?.reason === 'ignored')
      .map((file) => file.displayPath),
    ignoreFilesAbove: result.warnings.flatMap((warning) =>
      warning.kind === 'ignored_from_above' && warning.path !== undefined ? [warning.path] : [],
    ),
    tokenBudget: result.overBudgetCount > 0 ? result.tokenBudget : undefined,
    changed: request.changed,
  });
}

/**
 * The files a notification names: those whose content is not in the document. Not those a budget
 * of tokens left out: they may be most of a project, they are said as a number (which the result
 * has of all of them), and they are not to take the places of the files that are named.
 */
function namedFiles(): FileFilter {
  return firstFiles(
    MAX_LISTED_FILES,
    (file) => file.skipped !== undefined && file.skipped.reason !== 'over_budget',
  );
}
