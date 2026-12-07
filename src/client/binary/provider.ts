import * as fs from 'node:fs/promises';
import type { CfcExecutor } from '../exec/executor';
import { resolveBinary, type ResolverEnvironment } from './resolver';
import { verifyBinary, type VerifiedBinary } from './verifier';

/** Gives the cfc to run, verified. */
export interface BinaryProvider {
  /**
   * @throws CfcBinaryError if there is no usable cfc
   * @throws CancelledError if the caller cancelled while the executable was asked
   */
  get(signal?: AbortSignal): Promise<VerifiedBinary>;

  /** The cfc that was verified last, if it is still the one the settings name: known without waiting for a process. */
  known(): VerifiedBinary | undefined;
}

/**
 * Resolves and verifies the executable once, and again when the path of the settings or the file
 * itself changes (a cfc that was updated in place). A failure is not remembered: the next call
 * asks again.
 */
export class CachingBinaryProvider implements BinaryProvider {
  private cached?: { readonly key: string; readonly customPath: string; readonly binary: VerifiedBinary };

  constructor(
    private readonly executor: CfcExecutor,
    private readonly customPath: () => string,
    private readonly environment: ResolverEnvironment,
  ) {}

  async get(signal?: AbortSignal): Promise<VerifiedBinary> {
    const customPath = this.customPath();
    const resolved = await resolveBinary(customPath, this.environment);
    const key = `${customPath}\n${resolved.path}\n${await fingerprint(resolved.path)}`;
    if (this.cached?.key === key) return this.cached.binary;
    this.cached = undefined;
    const binary = await verifyBinary(this.executor, resolved, signal);
    this.cached = { key, customPath, binary };
    return binary;
  }

  known(): VerifiedBinary | undefined {
    return this.cached?.customPath === this.customPath() ? this.cached.binary : undefined;
  }
}

async function fingerprint(file: string): Promise<string> {
  const stats = await fs.stat(file);
  return `${stats.size}:${stats.mtimeMs}`;
}
