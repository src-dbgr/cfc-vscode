import * as os from 'node:os';
import * as path from 'node:path';
import { CHANGES_AND_BUDGET_VERSION, KEEP_TO_PROJECT_VERSION } from '../client/model/capabilities';
import {
  CfcBinaryError,
  CfcFailedError,
  CfcOutputLimitError,
  CfcSchemaError,
  type BinaryProblem,
  type CfcException,
} from '../client/model/errors';
import type { ChangedFiles } from '../client/model/options';
import type { CfcWarning, ConcatResult, ProgressEvent, Skipped } from '../client/model/results';
import { formatTokens } from '../context/textParsing';
import { formatInteger, Texts } from '../texts';

/*
 * How the values of the client are worded for a person: the one place that maps a skip reason, an
 * error kind or a binary problem to a text. Everything the extension says of them is worded here,
 * so it says the same everywhere.
 */

const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const SIZE_UNITS: readonly (readonly [number, string])[] = [
  [2 ** 10, 'KiB'],
  [2 ** 20, 'MiB'],
  [2 ** 30, 'GiB'],
];
const ELLIPSIS = '…';

/** How many names a message lists before it counts the rest. */
const MAX_LISTED = 2;
/** As long as a listed name gets. */
const MAX_NAME_LENGTH = 40;

/**
 * A size in the units the extension uses everywhere: powers of 1024 (`8 MiB`, `1.5 KiB`, `512 B`),
 * as cfc counts and as the setting is typed (`8M` is 8 MiB).
 */
export function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const rounded = (unit: number): number => Math.round((bytes / unit) * 100) / 100;
  // The unit is chosen for the number as it is shown: a byte less than 1 MiB is 1 MiB, not 1,024 KiB.
  const [unit, name] = SIZE_UNITS.find(([candidate]) => rounded(candidate) < 1024) ?? SIZE_UNITS[2]!;
  return `${decimal.format(rounded(unit))} ${name}`;
}

export function count(number: number): string {
  return formatInteger(number);
}

/**
 * A text as VS Code shows it and nothing else: **every text the extension shows passes through
 * here**, because parts of it are not the extension's own. A file name, a path, a message of cfc
 * or of the system, a revision, a line of standard error: somebody else wrote them, perhaps to be
 * shown.
 *
 * - VS Code turns `[text](command:…)` in a notification into a link that runs a command when it
 *   is clicked (and `https:` and `file:` likewise). A zero-width space after every `]` leaves the
 *   text as it reads and takes the link away, also where the two halves come from two parts of a
 *   message.
 * - A control character (a line feed in a file name) and a character that does not show or turns
 *   the direction of the text (U+202E shows `exe.png` as `gnp.exe`) are written as what they are,
 *   as cfc writes them in its tree.
 *
 * Applying it twice changes nothing more.
 */
export function plain(text: string): string {
  return text
    .replace(/(?<!\])\u200b|[\p{Cc}\u2028\u2029]|(?!\u200b)\p{Cf}/gu, visible)
    .replace(/\](?!\u200b)/g, ']\u200b');
}

function visible(character: string): string {
  const short: Record<string, string> = { '\n': '\\n', '\r': '\\r', '\t': '\\t' };
  return short[character] ?? `\\u{${(character.codePointAt(0) ?? 0).toString(16)}}`;
}

/** Something went wrong that is no failure of cfc: a defect of the extension, said rather than swallowed. */
export function unexpected(error: unknown): string {
  return plain(`${Texts.failure.unexpected}: ${error instanceof Error ? error.message : String(error)}`);
}

/** A number of tokens somebody chose (a budget), as it is typed where that is shorter: `100k`, `1M`, else `99,500`. */
export function tokens(number: number): string {
  const typed = formatTokens(number);
  return /[kM]$/.test(typed) ? typed : count(number);
}

/** Why the content of a file is not in the document, in a word or two. A reason without a text is said as cfc said it. */
export function skipReason(skipped: Skipped): string {
  return skipped.reason === 'other' ? skipped.wireReason : Texts.skip[skipped.reason];
}

/** An absolute path as a person names it: on Unix below the home directory from `~`, on Windows as it is. */
export function shownPath(file: string, home: string = os.homedir(), separator: string = path.sep): string {
  if (separator !== '/' || home === '' || home === '/') return file;
  if (file === home) return '~';
  return file.startsWith(home + '/') ? '~' + file.slice(home.length) : file;
}

/** The last name of a shown path, whichever separator it is written with. */
export function fileName(shown: string): string {
  return shown.slice(Math.max(shown.lastIndexOf('/'), shown.lastIndexOf('\\')) + 1);
}

/**
 * A name or a path for a place with little room: at most `maxLength` characters, the middle left
 * out where it is longer (`~/…/project/target`), so that where it begins and what it ends with can
 * still be read.
 */
export function brief(text: string, maxLength: number = MAX_NAME_LENGTH): string {
  if (text.length <= maxLength) return text;
  const separator = text.includes('/') || !text.includes('\\') ? '/' : '\\';
  const names = text.split(separator);
  // A path: where it begins (~, a drive, the first folder) if that leaves room, and as many of its last names as fit, whole.
  if (names.length > 1) {
    const tails: string[] = [];
    for (let index = names.length - 1, tail = ''; index >= 1; index--)
      tails.push((tail = separator + names[index]! + tail));
    for (const head of [names[0]! + separator + ELLIPSIS, ELLIPSIS]) {
      const tail = tails.findLast((candidate) => head.length + candidate.length <= maxLength);
      if (tail !== undefined) return head + tail;
    }
  }
  // One long name (or a last name too long to keep whole): its beginning and its end.
  const last = names.at(-1) ?? text;
  const kept = maxLength - 1;
  const end = Math.floor(kept / 2);
  return last.slice(0, kept - end) + ELLIPSIS + (end > 0 ? last.slice(-end) : '');
}

/**
 * The first few of some names, and how many more there are: `a, b, +3 more`.
 *
 * @param total how many there are in all, if `names` does not hold every one of them
 */
export function listed(names: readonly string[], total: number = names.length): string {
  const shown = names.slice(0, MAX_LISTED).map((name) => brief(name));
  const more = total - shown.length;
  return [...shown, ...(more > 0 ? [Texts.more(more)] : [])].join(', ');
}

/** What a document of the changed files is of: the root, by its name, and since when. */
export function changesOf(root: string, changes: ChangedFiles): string {
  const name = brief(fileName(root));
  return changes.since === undefined
    ? Texts.changesOf(name)
    : Texts.changesOfSince(name, brief(changes.since));
}

/** A warning of a run, in a sentence. A kind without a text of its own is said as cfc said it. */
export function warning(warning: CfcWarning): string {
  if (warning.path === undefined) return warning.message;
  switch (warning.kind) {
    case 'ignored_from_above':
      return Texts.warning.ignoredFromAbove(shownPath(warning.path));
    case 'output_in_project':
      return Texts.warning.outputInProject(shownPath(warning.path));
    case 'other':
      return warning.message;
  }
}

/**
 * What a document holds, in one line; then what was left out for a budget of tokens, which of the
 * changed files were deleted (they are no failure to embed: there is nothing to embed), what was
 * skipped for another reason, and what cfc warned of.
 */
export function summary(result: ConcatResult): string {
  const parts = [Texts.summary.files(result.embeddedCount), size(result.bytes)];
  if (result.tokens) parts.push(Texts.summary.tokens(count(result.tokens.count), result.tokens.encoding));
  const sentences = [parts.join(Texts.separator) + '.'];

  // What a budget left out is a number, not names: it may be most of a project.
  if (result.tokenBudget !== undefined && result.overBudgetCount > 0) {
    sentences.push(Texts.summary.leftOutForBudget(result.overBudgetCount, tokens(result.tokenBudget)));
  }
  // The numbers are those of all files of the run; the names are of the files the result holds, which is not every one.
  const named = result.files.filter((file) => file.skipped !== undefined);
  if (result.deletedCount > 0) {
    const deleted = named
      .filter((file) => file.skipped?.reason === 'deleted')
      .map((file) => fileName(file.displayPath));
    sentences.push(Texts.summary.deleted(result.deletedCount, listed(deleted, result.deletedCount)));
  }
  const skippedCount = result.skippedCount - result.overBudgetCount - result.deletedCount;
  if (skippedCount > 0) {
    const skipped = named
      .filter((file) => file.skipped?.reason !== 'over_budget' && file.skipped?.reason !== 'deleted')
      .map((file) => `${fileName(file.displayPath)} (${skipReason(file.skipped!)})`);
    sentences.push(Texts.summary.skipped(skippedCount, listed(skipped, skippedCount)));
  }
  for (const each of result.warnings) sentences.push(warning(each));
  return sentences.join(' ');
}

/** What a run is doing, for its progress. `undefined` for an event that changes nothing of what is shown. */
export function progress(event: ProgressEvent): { message: string; fraction?: number } | undefined {
  const shown = progressOf(event);
  return shown && { ...shown, message: plain(shown.message) };
}

function progressOf(event: ProgressEvent): { message: string; fraction?: number } | undefined {
  switch (event.event) {
    case 'scan':
      return { message: Texts.progress.scanning(count(event.entries)) };
    case 'fit':
      return { message: Texts.progress.fitting(count(event.offered), count(event.total)) };
    case 'file':
      return {
        message: Texts.progress.file(
          count(event.index),
          count(event.total),
          brief(fileName(event.displayPath)),
        ),
        // A run before the run that writes moves no bar: the bar would stand at its end when the second run begins.
        fraction: event.total > 0 && !event.preliminary ? event.index / event.total : undefined,
      };
    case 'cancelling':
      return { message: Texts.progress.cancelling };
    case 'warning':
    case 'error':
      return undefined;
  }
}

/** A failure in one line: what it is, and what went wrong. */
export function failure(failure: CfcException): string {
  return `${failureTitle(failure)}: ${failureText(failure)}`;
}

function failureTitle(failure: CfcException): string {
  if (failure instanceof CfcBinaryError) return Texts.failure.binary;
  if (!(failure instanceof CfcFailedError)) return Texts.failure.protocol;
  switch (failure.error.kind) {
    case 'invalid_pattern':
      return Texts.failure.invalidPattern;
    case 'output_too_large':
      return Texts.failure.tooLarge;
    case 'token_budget_too_small':
      return Texts.failure.tokenBudget;
    case 'invalid_revision':
      return Texts.failure.revision;
    case 'git':
      return Texts.failure.git;
    case 'write':
      return Texts.failure.write;
    case 'io':
    case 'invalid_utf8':
      return Texts.failure.read;
    // cfc refuses a file of the selection and the file it is to write with the same kinds.
    case 'outside_project':
    case 'not_a_file':
      return failure.error.pathIsOutput ? Texts.failure.write : Texts.failure.selection;
    case 'vcs_metadata':
      return Texts.failure.selection;
    case 'cancelled':
      return Texts.failure.cancelled;
    case 'usage':
    case 'internal':
    case 'unknown':
      return Texts.failure.generic;
  }
}

function failureText(failure: CfcException): string {
  if (failure instanceof CfcBinaryError) return binaryProblem(failure.problem);
  if (failure instanceof CfcSchemaError) return Texts.failure.schema(failure.found, failure.supported);
  if (failure instanceof CfcOutputLimitError) return Texts.failure.outputLimit(size(failure.limit));
  if (!(failure instanceof CfcFailedError)) return failure.message;
  const { error } = failure;
  switch (error.kind) {
    case 'output_too_large':
      return error.limit === undefined ? error.message : Texts.failure.tooLargeLimit(size(error.limit));
    case 'token_budget_too_small':
      return error.tokenBudget === undefined || error.tokensNeeded === undefined
        ? error.message
        : Texts.failure.tokenBudgetNeeded(count(error.tokensNeeded), tokens(error.tokenBudget));
    // A usage error is the extension's own doing, not the user's: say so and show what cfc said.
    case 'usage':
      return Texts.failure.usage(error.message);
    default:
      return error.message;
  }
}

export function binaryProblem(problem: BinaryProblem): string {
  switch (problem.kind) {
    case 'custom_not_found':
      return Texts.binary.customNotFound(problem.path);
    case 'custom_not_executable':
      return Texts.binary.customNotExecutable(problem.path);
    case 'unsupported_platform':
      return Texts.binary.unsupportedPlatform(problem.platform, problem.arch);
    case 'bundle_missing':
      return Texts.binary.bundleMissing(problem.expectedAt);
    case 'install_failed':
      return Texts.binary.installFailed(problem.detail);
    case 'not_runnable':
      return Texts.binary.notRunnable(problem.path, problem.detail);
    case 'incompatible_schema':
      return Texts.binary.incompatibleSchema(problem.path, problem.found, problem.supported);
    case 'too_old':
      return Texts.binary.tooOld(problem.path, problem.version, problem.minimum, problem.missing.join(', '));
  }
}

/** The version of cfc the changed files and the budget of tokens came with, for a message that names it. */
export const NEWER_CFC = CHANGES_AND_BUDGET_VERSION;

/** The version of cfc that first keeps a run to its project, for a message that names it. */
export const KEEPING_CFC = KEEP_TO_PROJECT_VERSION;
