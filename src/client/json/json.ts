import * as path from 'node:path';
import { CfcProtocolError, CfcSchemaError, errorKindOf, type CfcError } from '../model/errors';
import type { CfcCommand, FileFilter, ResultOf } from '../model/options';
import {
  skipReasonOf,
  warningKindOf,
  type CfcWarning,
  type ConcatResult,
  type FileEntry,
  type PlanResult,
  type ProgressEvent,
  type Skipped,
  type TokenCount,
  type VersionInfo,
} from '../model/results';
import { JsonObject } from './fields';

/** The schema version of the JSON this extension reads. */
export const SCHEMA_VERSION = 1;

/** What cfc wrote to standard output with `--json`: a result, or the error object. */
export type CfcOutput<R> =
  { readonly ok: true; readonly result: R } | { readonly ok: false; readonly error: CfcError };

/** The names of the JSON of cfc (`docs/cli.md`). Nothing else in the extension names a field or an event. */
const Field = {
  SCHEMA_VERSION: 'schema_version',
  ERROR: 'error',
  ROOT: 'root',
  FORMAT: 'format',
  OUTPUT: 'output',
  BYTES: 'bytes',
  TOKENS: 'tokens',
  TOKEN_BUDGET: 'token_budget',
  COUNTS: 'counts',
  EMBEDDED: 'embedded',
  SKIPPED: 'skipped',
  SELECTED: 'selected',
  LEFT_OUT: 'left_out',
  FILES: 'files',
  WARNINGS: 'warnings',
  DOCUMENT: 'document',
  ESTIMATED_BYTES: 'estimated_bytes',
  TOTAL_BYTES: 'total_bytes',
  VERSION: 'version',
  COMMANDS: 'commands',
  FORMATS: 'formats',
  TOKEN_ENCODINGS: 'token_encodings',
  FEATURES: 'features',
  PATH: 'path',
  RELATIVE_PATH: 'relative_path',
  DISPLAY_PATH: 'display_path',
  SIZE: 'size',
  IN_DOCUMENT: 'in_document',
  REASON: 'reason',
  MESSAGE: 'message',
  CHANGE: 'change',
  KIND: 'kind',
  FROM: 'from',
  ENCODING: 'encoding',
  COUNT: 'count',
  PATTERN: 'pattern',
  LIMIT: 'limit',
  TOKENS_NEEDED: 'tokens_needed',
  EVENT: 'event',
  ENTRIES: 'entries',
  OFFERED: 'offered',
  TOTAL: 'total',
  TAKEN: 'taken',
  INDEX: 'index',
} as const;

const Event = {
  SCAN: 'scan',
  FIT: 'fit',
  FILE: 'file',
  WARNING: 'warning',
  CANCELLING: 'cancelling',
  ERROR: 'error',
} as const;

/**
 * Reads the one object cfc writes to standard output into the typed model: the result of
 * `command`, or the failure.
 *
 * A field the schema does not describe is not looked at, which is how fields that were added are
 * tolerated; enumeration values that were added become "something else" (the skip reason `other`,
 * the error kind `unknown`, an event that is passed over), as the stability rules of the schema
 * ask of a reader.
 *
 * @param keep which of the listed files the result holds; the counts are those of all files
 * @throws CfcProtocolError if what is read is not what the schema promises
 * @throws CfcSchemaError if it is of another schema version
 */
export function parseOutput<C extends CfcCommand>(
  command: C,
  stdout: string,
  keep: FileFilter = () => true,
): CfcOutput<ResultOf<C>> {
  let value: unknown;
  try {
    value = JSON.parse(stdout);
  } catch (error) {
    throw new CfcProtocolError(`The cfc output is not JSON (${(error as Error).message})`, { cause: error });
  }
  const root = JsonObject.of(value, 'The top level');
  // Another schema may have other types anywhere: say what is wrong, not what a reader tripped over.
  const schemaVersion = root.number(Field.SCHEMA_VERSION);
  if (schemaVersion !== SCHEMA_VERSION) throw new CfcSchemaError(schemaVersion, SCHEMA_VERSION);

  const failure = root.optionalObject(Field.ERROR);
  if (failure) return { ok: false, error: aboutOutput(command, error(failure)) };
  const result =
    command.name === 'concat'
      ? concat(root, keep)
      : command.name === 'plan'
        ? plan(root, keep)
        : version(root);
  return { ok: true, result: result as ResultOf<C> };
}

/**
 * Parses a line of `--progress`. `undefined` for an event this extension does not know, and for a
 * line that is no event at all: progress is for showing, a line that cannot be read fails nothing.
 */
export function parseProgressLine(line: string): ProgressEvent | undefined {
  if (line.trim() === '') return undefined;
  try {
    const event = JsonObject.of(JSON.parse(line), 'A progress line');
    switch (event.string(Field.EVENT)) {
      case Event.SCAN:
        return {
          event: 'scan',
          entries: event.number(Field.ENTRIES),
          path: event.optionalString(Field.PATH),
        };
      case Event.FIT:
        return {
          event: 'fit',
          offered: event.number(Field.OFFERED),
          total: event.number(Field.TOTAL),
          taken: event.number(Field.TAKEN),
        };
      case Event.FILE:
        return {
          event: 'file',
          index: event.number(Field.INDEX),
          total: event.number(Field.TOTAL),
          displayPath: event.string(Field.DISPLAY_PATH),
          bytes: event.number(Field.BYTES),
          skippedReason: event.optionalString(Field.SKIPPED),
        };
      case Event.WARNING:
        return { event: 'warning', warning: warning(event) };
      case Event.CANCELLING:
        return { event: 'cancelling' };
      case Event.ERROR:
        return { event: 'error', error: error(event) };
      default:
        return undefined;
    }
  } catch {
    return undefined;
  }
}

/** The files of an output as the filter kept them, and what is counted over all of them. */
function files(
  root: JsonObject,
  keep: FileFilter,
): { kept: FileEntry[]; overBudget: number; deleted: number } {
  const kept: FileEntry[] = [];
  let overBudget = 0;
  let deleted = 0;
  for (const object of root.objects(Field.FILES)) {
    const file = fileEntry(object);
    if (file.skipped?.reason === 'over_budget') overBudget++;
    if (file.skipped?.reason === 'deleted') deleted++;
    if (keep(file)) kept.push(file);
  }
  return { kept, overBudget, deleted };
}

function concat(root: JsonObject, keep: FileFilter): ConcatResult {
  const counts = root.object(Field.COUNTS);
  const listed = files(root, keep);
  return {
    root: root.string(Field.ROOT),
    format: root.string(Field.FORMAT),
    output: root.optionalString(Field.OUTPUT),
    bytes: root.number(Field.BYTES),
    tokens: tokenCount(root),
    embeddedCount: counts.number(Field.EMBEDDED),
    skippedCount: counts.number(Field.SKIPPED),
    files: listed.kept,
    warnings: warnings(root),
    document: root.optionalString(Field.DOCUMENT),
    tokenBudget: root.optionalNumber(Field.TOKEN_BUDGET),
    overBudgetCount: listed.overBudget,
    deletedCount: listed.deleted,
  };
}

function plan(root: JsonObject, keep: FileFilter): PlanResult {
  const counts = root.object(Field.COUNTS);
  const listed = files(root, keep);
  return {
    root: root.string(Field.ROOT),
    format: root.string(Field.FORMAT),
    estimatedBytes: root.number(Field.ESTIMATED_BYTES),
    totalBytes: root.number(Field.TOTAL_BYTES),
    selectedCount: counts.number(Field.SELECTED),
    leftOutCount: counts.number(Field.LEFT_OUT),
    files: listed.kept,
    warnings: warnings(root),
    tokens: tokenCount(root),
    tokenBudget: root.optionalNumber(Field.TOKEN_BUDGET),
    overBudgetCount: listed.overBudget,
  };
}

function version(root: JsonObject): VersionInfo {
  return {
    schemaVersion: root.number(Field.SCHEMA_VERSION),
    version: root.string(Field.VERSION),
    commands: root.strings(Field.COMMANDS),
    formats: root.strings(Field.FORMATS),
    tokenEncodings: root.strings(Field.TOKEN_ENCODINGS),
    features: root.strings(Field.FEATURES),
  };
}

function warnings(root: JsonObject): CfcWarning[] {
  return root.has(Field.WARNINGS) ? root.objects(Field.WARNINGS).map(warning) : [];
}

function fileEntry(file: JsonObject): FileEntry {
  const change = file.optionalObject(Field.CHANGE);
  return {
    path: file.optionalString(Field.PATH),
    relativePath: file.optionalString(Field.RELATIVE_PATH),
    displayPath: file.string(Field.DISPLAY_PATH),
    size: file.optionalNumber(Field.SIZE),
    inDocument: file.boolean(Field.IN_DOCUMENT),
    skipped: skipped(file.optionalObject(Field.SKIPPED)),
    change: change && { kind: change.string(Field.KIND), from: change.optionalString(Field.FROM) },
  };
}

function skipped(object: JsonObject | undefined): Skipped | undefined {
  if (!object) return undefined;
  const reason = object.string(Field.REASON);
  return {
    reason: skipReasonOf(reason),
    wireReason: reason,
    size: object.optionalNumber(Field.SIZE),
    message: object.optionalString(Field.MESSAGE),
  };
}

function tokenCount(root: JsonObject): TokenCount | undefined {
  const tokens = root.optionalObject(Field.TOKENS);
  return tokens && { encoding: tokens.string(Field.ENCODING), count: tokens.number(Field.COUNT) };
}

function warning(object: JsonObject): CfcWarning {
  const kind = object.string(Field.KIND);
  return {
    kind: warningKindOf(kind),
    wireKind: kind,
    message: object.string(Field.MESSAGE),
    path: object.optionalString(Field.PATH),
  };
}

/**
 * Marks a failure whose path is the output file of the command. cfc writes that path as it was
 * given it, made absolute, so it is compared as a path and nothing is looked up on disk.
 */
function aboutOutput(command: CfcCommand, failure: CfcError): CfcError {
  if (command.name !== 'concat' || command.destination.kind !== 'to_file' || failure.path === undefined)
    return failure;
  return path.resolve(failure.path) === path.resolve(command.destination.file)
    ? { ...failure, pathIsOutput: true }
    : failure;
}

function error(object: JsonObject): CfcError {
  const kind = object.string(Field.KIND);
  return {
    kind: errorKindOf(kind),
    wireKind: kind,
    message: object.string(Field.MESSAGE),
    path: object.optionalString(Field.PATH),
    pattern: object.optionalString(Field.PATTERN),
    limit: object.optionalNumber(Field.LIMIT),
    tokenBudget: object.optionalNumber(Field.TOKEN_BUDGET),
    tokensNeeded: object.optionalNumber(Field.TOKENS_NEEDED),
  };
}
