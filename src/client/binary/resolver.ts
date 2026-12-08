import { constants as fsConstants } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { CfcBinaryError } from '../model/errors';
import { readBundle, runsOn, type Host } from './bundle';

/** The executable to run, before it was asked what it is. */
export interface ResolvedBinary {
  readonly path: string;
  /** The version of the bundle if this is the bundled cfc; `undefined` for one of the user's own. */
  readonly bundledVersion?: string;
}

export interface ResolverEnvironment {
  /** The directory the extension is installed in. */
  readonly extensionPath: string;
  /** A directory the extension may write, for a copy of a bundled cfc that cannot be run where it lies. */
  readonly storagePath: string;
  readonly host?: Host;
  readonly home?: string;
}

/**
 * Says which executable to run: the one the settings name, else the bundled one.
 *
 * @param customPath the path of the settings; empty is the bundled cfc
 * @throws CfcBinaryError if there is none that could be run
 */
export async function resolveBinary(
  customPath: string,
  environment: ResolverEnvironment,
): Promise<ResolvedBinary> {
  const custom = customPath.trim();
  return custom === ''
    ? bundled(environment)
    : { path: await customBinary(custom, environment.home ?? os.homedir()) };
}

async function customBinary(written: string, home: string): Promise<string> {
  const file = path.resolve(
    written === '~' || /^~[\\/]/.test(written) ? path.join(home, written.slice(1)) : written,
  );
  const isFile = await fs.stat(file).then(
    (stats) => stats.isFile(),
    () => false,
  );
  if (!isFile) throw new CfcBinaryError({ kind: 'custom_not_found', path: file });
  if (!(await isExecutable(file))) throw new CfcBinaryError({ kind: 'custom_not_executable', path: file });
  return file;
}

async function bundled(environment: ResolverEnvironment): Promise<ResolvedBinary> {
  const host = environment.host ?? { platform: process.platform, arch: process.arch };
  const bundle = await readBundle(environment.extensionPath);
  // The universal package holds no cfc: it is what VS Code installs where there is no package of the platform.
  if (!bundle || !runsOn(bundle, host)) throw new CfcBinaryError({ kind: 'unsupported_platform', ...host });
  if (!(await exists(bundle.executable)))
    throw new CfcBinaryError({ kind: 'bundle_missing', expectedAt: bundle.executable });
  const runnable = await makeRunnable(
    bundle.executable,
    path.join(environment.storagePath, 'cfc', bundle.version, bundle.target),
  );
  return { path: runnable, bundledVersion: bundle.version };
}

/**
 * The bundled cfc where it can be run. A package keeps the executable bit, but the extension does
 * not rely on it: it is set if it is missing, and if that cannot be done (an installation the user
 * may not write) the executable is copied once to the storage of the extension, and that copy is
 * used from then on.
 */
async function makeRunnable(executable: string, fallbackDirectory: string): Promise<string> {
  if (await isExecutable(executable)) return executable;
  try {
    await fs.chmod(executable, 0o755);
    if (await isExecutable(executable)) return executable;
  } catch {
    // Read-only: the copy below.
  }
  const copy = path.join(fallbackDirectory, path.basename(executable));
  try {
    // The directory is one of this version and target: a copy of the same size that can be run is the copy of an earlier start.
    const [original, earlier] = await Promise.all([
      fs.stat(executable),
      fs.stat(copy).catch(() => undefined),
    ]);
    if (earlier?.isFile() && earlier.size === original.size && (await isExecutable(copy))) return copy;
    await fs.mkdir(fallbackDirectory, { recursive: true });
    await fs.copyFile(executable, copy);
    await fs.chmod(copy, 0o755);
    return copy;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new CfcBinaryError({ kind: 'install_failed', path: executable, detail }, { cause: error });
  }
}

function exists(file: string): Promise<boolean> {
  return fs.access(file).then(
    () => true,
    () => false,
  );
}

/** On Windows every file that is there may be run, as far as this can tell. */
function isExecutable(file: string): Promise<boolean> {
  return fs.access(file, fsConstants.X_OK).then(
    () => true,
    () => false,
  );
}
