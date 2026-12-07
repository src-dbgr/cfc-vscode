import * as fs from 'node:fs/promises';
import * as path from 'node:path';

/** Where a package of the extension holds its cfc, relative to the directory of the extension. */
export const BUNDLE_DIRECTORY = 'bin';

/** The file the build writes beside the executable (`scripts/lib/cfc-bundle.mjs`). */
export const BUNDLE_MANIFEST = 'cfc-bundle.json';

/** What a package of the extension bundles, as its build says. The extension has no version and no list of targets of its own. */
export interface Bundle {
  /** The version of the bundled cfc. */
  readonly version: string;
  /** The platform the package is for, as `vsce package --target` names it (`darwin-arm64`). */
  readonly target: string;
  /** The executable, absolute. */
  readonly executable: string;
}

/** The operating system and processor the extension runs on, as Node names them. */
export interface Host {
  readonly platform: string;
  readonly arch: string;
}

/** Reads the manifest of the bundle; `undefined` if this installation holds none. */
export async function readBundle(extensionPath: string): Promise<Bundle | undefined> {
  const directory = path.join(extensionPath, BUNDLE_DIRECTORY);
  try {
    const manifest: unknown = JSON.parse(await fs.readFile(path.join(directory, BUNDLE_MANIFEST), 'utf8'));
    if (typeof manifest !== 'object' || manifest === null) return undefined;
    const { version, target, executable } = manifest as Record<string, unknown>;
    if (typeof version !== 'string' || typeof target !== 'string' || typeof executable !== 'string')
      return undefined;
    // A name, not a path: the executable lies beside its manifest.
    if (executable !== path.basename(executable)) return undefined;
    return { version, target, executable: path.join(directory, executable) };
  } catch {
    return undefined;
  }
}

/**
 * Whether the cfc of a package runs on a host: on the platform it was built for, and the x64 one
 * for Windows also on arm64, whose emulation runs it.
 */
export function runsOn(target: string, host: Host): boolean {
  if (target === `${host.platform}-${host.arch}`) return true;
  return target === 'win32-x64' && host.platform === 'win32' && host.arch === 'arm64';
}
