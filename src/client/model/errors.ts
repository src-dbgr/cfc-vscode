/** What went wrong, as `error.kind` tells it. `unknown` is a kind this extension does not know: still a failure. */
export const ERROR_KINDS = [
  'usage',
  'invalid_pattern',
  'outside_project',
  'not_a_file',
  'vcs_metadata',
  'invalid_revision',
  'output_too_large',
  'token_budget_too_small',
  'cancelled',
  'io',
  'git',
  'write',
  'invalid_utf8',
  'internal',
] as const;

export type CfcErrorKind = (typeof ERROR_KINDS)[number] | 'unknown';

export function errorKindOf(wireKind: string): CfcErrorKind {
  return (ERROR_KINDS as readonly string[]).includes(wireKind) ? (wireKind as CfcErrorKind) : 'unknown';
}

/** The error object of cfc. */
export interface CfcError {
  readonly kind: CfcErrorKind;
  /** The kind as cfc wrote it, also where {@link kind} is `unknown`. */
  readonly wireKind: string;
  /** One sentence for a person. */
  readonly message: string;
  readonly path?: string;
  /**
   * Set where {@link path} is the file the run was asked to write the document to, and so not a
   * file of the selection, whatever the kind: for `write`, whose path is always that file, and for
   * `outside_project` and `not_a_file`, which cfc tells of a file of the selection as well, so that
   * which of the two it is shows only against what was asked.
   */
  readonly pathIsOutput?: true;
  /** Only for `invalid_pattern`. */
  readonly pattern?: string;
  /** Only for `output_too_large`: the limit in bytes. */
  readonly limit?: number;
  /** Only for `token_budget_too_small`: the budget in tokens. */
  readonly tokenBudget?: number;
  /** Only for `token_budget_too_small`: the tokens the document takes before its first file. */
  readonly tokensNeeded?: number;
}

/** Why there is no usable cfc executable. A value for the user interface to word, not a text. */
export type BinaryProblem =
  /** The path of the settings names no file. */
  | { readonly kind: 'custom_not_found'; readonly path: string }
  /** The file of the settings may not be executed. */
  | { readonly kind: 'custom_not_executable'; readonly path: string }
  /** This package of the extension holds no cfc for this operating system and processor: the universal package, or one of another platform. */
  | { readonly kind: 'unsupported_platform'; readonly platform: string; readonly arch: string }
  /** The package says it holds a cfc and the file is not there: the installation is damaged. */
  | { readonly kind: 'bundle_missing'; readonly expectedAt: string }
  /** The bundled cfc could not be made executable or copied to where it can run. */
  | { readonly kind: 'install_failed'; readonly path: string; readonly detail: string }
  /** The executable does not answer `version --json`: it is no cfc, too old, or cannot run here. */
  | { readonly kind: 'not_runnable'; readonly path: string; readonly detail: string }
  | {
      readonly kind: 'incompatible_schema';
      readonly path: string;
      readonly found: number;
      readonly supported: number;
    }
  /** A cfc that is older than the extension needs, or lacks abilities it relies on. */
  | {
      readonly kind: 'too_old';
      readonly path: string;
      readonly version: string;
      readonly minimum: string;
      readonly missing: readonly string[];
    };

/** Every failure of the cfc client. Cancellation is not one: it is a {@link CancelledError}. */
export abstract class CfcException extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

/** cfc ran and reported a failure. */
export class CfcFailedError extends CfcException {
  constructor(
    readonly error: CfcError,
    readonly exitCode: number | null,
  ) {
    super(error.message);
  }
}

/** cfc could not be started, or what it wrote is not what `docs/cli.md` promises. */
export class CfcProtocolError extends CfcException {}

/** cfc wrote more than a command of its kind may: the output was not read to its end, and the process was ended. */
export class CfcOutputLimitError extends CfcException {
  constructor(readonly limit: number) {
    super(`cfc wrote more than ${limit} bytes`);
  }
}

/** cfc writes a JSON schema this extension does not read. */
export class CfcSchemaError extends CfcException {
  constructor(
    readonly found: number,
    readonly supported: number,
  ) {
    super(`cfc writes schema version ${found}, this extension reads ${supported}`);
  }
}

/** No usable cfc executable; {@link problem} says why. */
export class CfcBinaryError extends CfcException {
  constructor(
    readonly problem: BinaryProblem,
    options?: ErrorOptions,
  ) {
    super(`No usable cfc: ${problem.kind}`, options);
  }
}

/** The run was cancelled by its caller. The process has ended by the time this is thrown. */
export class CancelledError extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'CancelledError';
  }
}
