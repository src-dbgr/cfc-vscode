/** One run of an executable. */
export interface ProcessRequest {
  /** The file to run. It is started directly: no shell reads the command line. */
  readonly executable: string;
  /** The arguments, each handed over as it is. */
  readonly args: readonly string[];
  /** What is written to standard input, which is then closed. */
  readonly stdin?: Buffer;
  /** How many bytes of standard output are read before the process is ended and the run fails. */
  readonly maxStdoutBytes: number;
  /** Aborting it ends the process; the run then fails with a `CancelledError` once the process has exited. */
  readonly signal?: AbortSignal;
  /** Receives every line of standard error while the process runs. */
  readonly onStderrLine?: (line: string) => void;
  /**
   * Called if the process, after it was told to end, did not end the way a cfc that tidies up
   * does (it was killed, or it had died by itself): what it was writing may have been left behind.
   */
  readonly onLeftUntidy?: (pid: number) => void;
}

export interface ProcessResult {
  /** `null` if a signal ended the process. */
  readonly exitCode: number | null;
  readonly stdout: string;
  /** The last lines of standard error, for saying what a process that failed had to say. */
  readonly stderrTail: string;
}

/**
 * The seam to the operating system: runs a process to its end.
 *
 * @throws CfcProtocolError if the process cannot be started
 * @throws CfcOutputLimitError if it writes more than the request allows
 * @throws CancelledError if the request was aborted
 */
export interface ProcessRunner {
  run(request: ProcessRequest): Promise<ProcessResult>;
}
