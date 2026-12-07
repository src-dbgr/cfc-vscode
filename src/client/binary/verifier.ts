import type { CfcExecutor } from '../exec/executor';
import { SCHEMA_VERSION } from '../json/json';
import { MINIMUM_VERSION } from '../model/capabilities';
import { CfcBinaryError, CfcException, CfcSchemaError } from '../model/errors';
import { capabilitiesOf, type VersionInfo } from '../model/results';
import type { ResolvedBinary } from './resolver';

/** An executable that was asked what it is, and is a cfc the extension can work with. */
export interface VerifiedBinary extends ResolvedBinary {
  readonly version: VersionInfo;
}

/**
 * Asks an executable `cfc version --json` and takes it only if it writes the schema this extension
 * reads and has the abilities every run relies on, which a cfc has from {@link MINIMUM_VERSION} on.
 *
 * The abilities decide, not the number: a cfc that names them is used whatever it calls itself
 * (a build from its repository), and the minimum version is what the message names for one that
 * does not.
 *
 * @throws CfcBinaryError with what is wrong
 * @throws CancelledError if the caller cancelled
 */
export async function verifyBinary(
  executor: CfcExecutor,
  binary: ResolvedBinary,
  signal?: AbortSignal,
): Promise<VerifiedBinary> {
  let version: VersionInfo;
  try {
    version = await executor.execute(binary.path, { name: 'version' }, { signal });
  } catch (error) {
    if (error instanceof CfcSchemaError) {
      throw new CfcBinaryError(
        { kind: 'incompatible_schema', path: binary.path, found: error.found, supported: SCHEMA_VERSION },
        { cause: error },
      );
    }
    if (error instanceof CfcException) {
      throw new CfcBinaryError(
        { kind: 'not_runnable', path: binary.path, detail: error.message },
        { cause: error },
      );
    }
    throw error;
  }
  const missing = capabilitiesOf(version).missingRequired;
  if (missing.length > 0) {
    throw new CfcBinaryError({
      kind: 'too_old',
      path: binary.path,
      version: version.version,
      minimum: MINIMUM_VERSION,
      missing,
    });
  }
  return { ...binary, version };
}
