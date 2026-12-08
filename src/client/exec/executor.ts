import { argumentsOf } from '../args/arguments';
import { parseOutput, parseProgressLine } from '../json/json';
import { CfcException, CfcFailedError, CfcProtocolError } from '../model/errors';
import { ExitCode } from '../model/exitCodes';
import type { CfcCommand, FileFilter, ResultOf } from '../model/options';
import type { ProgressListener } from '../model/results';
import type { ProcessResult, ProcessRunner } from '../process/runner';
import { removeLeftovers } from './outputFileCleanup';

export interface ExecuteOptions {
  /** Which of the listed files the result holds. */
  readonly keep?: FileFilter;
  /** Receives the events of `--progress` (`concat` and `plan`). */
  readonly onProgress?: ProgressListener;
  /** Aborting it ends cfc; the call then fails with a `CancelledError` once the process has exited. */
  readonly signal?: AbortSignal;
}

/** The answer of `version` is a few hundred bytes. This also bounds what a configured path that is no cfc can make the extension read. */
export const MAX_VERSION_OUTPUT_BYTES = 64 * 1024;

/**
 * The largest document that is ever held in memory (for the clipboard), in bytes: a run that asks
 * for more is refused by cfc before the document is built.
 */
export const MAX_DOCUMENT_BYTES = 32 * 1024 * 1024;

/**
 * As much as the list of files of a result may weigh as JSON: that of a project of some two hundred
 * thousand files. It is held as bytes and as text for a moment, and then as objects.
 */
export const MAX_LISTING_BYTES = 64 * 1024 * 1024;

/**
 * Runs one command of cfc on a given executable and turns what comes back into the typed result or
 * the typed failure: arguments from `argumentsOf`, the process from the {@link ProcessRunner}, the
 * answer from `parseOutput`. It holds no state and knows no editor.
 */
export class CfcExecutor {
  constructor(private readonly runner: ProcessRunner) {}

  /**
   * @throws CfcException if cfc fails, cannot be started, or answers with what is not its schema
   * @throws CancelledError if the caller cancelled; the process has ended by then
   */
  async execute<C extends CfcCommand>(
    executable: string,
    command: C,
    options: ExecuteOptions = {},
  ): Promise<ResultOf<C>> {
    const bounded = boundedCommand(command);
    const { onProgress } = options;
    const invocation = argumentsOf(bounded, bounded.name !== 'version' && onProgress !== undefined);
    const leftovers: Promise<void>[] = [];
    let result: ProcessResult;
    try {
      result = await this.runner.run({
        executable,
        args: invocation.args,
        stdin: invocation.stdin,
        maxStdoutBytes: maxStdoutBytes(bounded),
        signal: options.signal,
        onStderrLine: onProgress
          ? (line) => {
              const event = parseProgressLine(line);
              if (event) onProgress(event);
            }
          : undefined,
        onLeftUntidy: (pid) => {
          if (bounded.name === 'concat' && bounded.destination.kind === 'to_file') {
            leftovers.push(removeLeftovers(bounded.destination.file, pid));
          }
        },
      });
    } finally {
      await Promise.all(leftovers);
    }
    return decode(bounded, result, options.keep);
  }
}

function decode<C extends CfcCommand>(command: C, result: ProcessResult, keep?: FileFilter): ResultOf<C> {
  let output;
  try {
    output = parseOutput(command, result.stdout, keep);
  } catch (error) {
    if (error instanceof CfcProtocolError)
      throw new CfcProtocolError(describeUnreadable(result, error), { cause: error });
    throw error;
  }
  if (!output.ok) throw new CfcFailedError(output.error, result.exitCode);
  if (result.exitCode !== ExitCode.SUCCESS) {
    throw new CfcProtocolError(`cfc ended with exit code ${result.exitCode} and reported no error`);
  }
  return output.result;
}

function describeUnreadable(result: ProcessResult, cause: CfcException): string {
  const said = result.stderrTail
    .split('\n')
    .filter((line) => line.trim() !== '')
    .at(-1);
  return `${cause.message} (exit code ${result.exitCode})` + (said ? `: ${said}` : '');
}

/**
 * A command that hands the document over in memory never asks for more than
 * {@link MAX_DOCUMENT_BYTES}, whatever its caller allows: cfc then refuses a larger one itself.
 */
export function boundedCommand<C extends CfcCommand>(command: C): C {
  if (command.name !== 'concat' || command.destination.kind !== 'in_result') return command;
  return {
    ...command,
    maxOutputBytes: Math.min(command.maxOutputBytes ?? MAX_DOCUMENT_BYTES, MAX_DOCUMENT_BYTES),
  };
}

/**
 * How much of an output is read. The answer of `version` is small. The other outputs are lists of
 * files; a document comes on top, bounded by what the run allowed it to be (as JSON a text of
 * source code is a little longer than it is, and twice as long at the very most).
 */
export function maxStdoutBytes(command: CfcCommand): number {
  switch (command.name) {
    case 'version':
      return MAX_VERSION_OUTPUT_BYTES;
    case 'plan':
      return MAX_LISTING_BYTES;
    case 'concat':
      return command.destination.kind === 'in_result'
        ? MAX_LISTING_BYTES + 2 * (command.maxOutputBytes ?? MAX_DOCUMENT_BYTES)
        : MAX_LISTING_BYTES;
  }
}
