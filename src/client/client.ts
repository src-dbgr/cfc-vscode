import type { BinaryProvider } from './binary/provider';
import type { VerifiedBinary } from './binary/verifier';
import type { CfcExecutor, ExecuteOptions } from './exec/executor';
import type { CfcCapabilities } from './model/capabilities';
import type { ConcatCommand, PlanCommand } from './model/options';
import { capabilitiesOf, type ConcatResult, type PlanResult } from './model/results';

/**
 * The commands of cfc on the verified executable, and what that executable can do. It does not
 * resolve its executable: it is given a {@link BinaryProvider}.
 */
export class CfcClient {
  constructor(
    private readonly binaries: BinaryProvider,
    private readonly executor: CfcExecutor,
  ) {}

  /** The cfc in use, asked what it is if that has not been done yet. */
  binary(signal?: AbortSignal): Promise<VerifiedBinary> {
    return this.binaries.get(signal);
  }

  async capabilities(signal?: AbortSignal): Promise<CfcCapabilities> {
    return capabilitiesOf((await this.binary(signal)).version);
  }

  /** The cfc in use, if it has said already what it is; never waits. */
  knownBinary(): VerifiedBinary | undefined {
    return this.binaries.known();
  }

  async concat(command: ConcatCommand, options?: ExecuteOptions): Promise<ConcatResult> {
    return this.executor.execute((await this.binary(options?.signal)).path, command, options);
  }

  async plan(command: PlanCommand, options?: ExecuteOptions): Promise<PlanResult> {
    return this.executor.execute((await this.binary(options?.signal)).path, command, options);
  }
}
