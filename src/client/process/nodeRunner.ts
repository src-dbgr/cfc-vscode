import { execFile, spawn, type ChildProcess } from 'node:child_process';
import * as path from 'node:path';
import { CancelledError, CfcOutputLimitError, CfcProtocolError } from '../model/errors';
import { ExitCode } from '../model/exitCodes';
import { LineSplitter } from './lineSplitter';
import type { ProcessRequest, ProcessResult, ProcessRunner } from './runner';

/** How long each step of ending a process may take. No wait is without a limit. */
export interface Timings {
  /** How long a process that was asked to end is given before it is killed. */
  readonly graceMs: number;
  /** How long a process that was killed is waited for before the run is given up. */
  readonly afterKillMs: number;
  /** How long the end of the output is waited for once the process has exited. */
  readonly afterExitMs: number;
}

export const DEFAULT_TIMINGS: Timings = { graceMs: 10_000, afterKillMs: 5_000, afterExitMs: 2_000 };

const STDERR_TAIL_LINES = 5;

/**
 * Runs a process with Node's `child_process.spawn`: the executable is started directly with its
 * arguments as an array. There is no shell anywhere, so nothing in a path, a pattern or a revision
 * is ever interpreted.
 *
 * **Ending a process** (a cancellation, or an output beyond its limit):
 *
 * - **On Unix** the process is sent SIGTERM, which cfc answers by ending cleanly with exit code
 *   130: no partial output, no temporary file, and the git it may have started is gone with it.
 *   The process is started as the leader of a process group of its own, so that one that has not
 *   ended after {@link Timings.graceMs} can be killed together with everything it started.
 * - **On Windows** there is no signal a process could answer: what cancels a cfc there is a
 *   console event, and Node can send none to a process without a console of its own. So the
 *   process is ended outright, as a tree (`taskkill /T /F`), which takes the git it may have
 *   started with it. It cannot tidy up then; {@link ProcessRequest.onLeftUntidy} is told, and the
 *   caller removes what was left.
 *
 * **A process has ended when it has exited**, not when its output has: the two differ where it
 * started another that outlives it and holds its pipes open. Once it has exited, the end of its
 * output is waited for {@link Timings.afterExitMs} and no more.
 */
export class NodeProcessRunner implements ProcessRunner {
  constructor(
    private readonly timings: Timings = DEFAULT_TIMINGS,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}

  run(request: ProcessRequest): Promise<ProcessResult> {
    if (request.signal?.aborted) return Promise.reject(new CancelledError());
    return new Promise<ProcessResult>((resolve, reject) => {
      const windows = this.platform === 'win32';
      let child: ChildProcess;
      try {
        child = spawn(request.executable, [...request.args], {
          shell: false,
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
          // A process group of its own, so that the group can be killed.
          detached: !windows,
        });
      } catch (error) {
        reject(notStarted(request.executable, error));
        return;
      }

      const stdout: Buffer[] = [];
      let stdoutBytes = 0;
      const stderrTail: string[] = [];
      const stderr = new LineSplitter((line) => {
        stderrTail.push(line.slice(0, 500));
        if (stderrTail.length > STDERR_TAIL_LINES) stderrTail.shift();
        request.onStderrLine?.(line);
      });

      /** Why the process is being ended, if it is. */
      let ending: Error | undefined;
      let started = false;
      let settled = false;
      let exit: { code: number | null } | undefined;
      const timers = new Set<NodeJS.Timeout>();
      const later = (milliseconds: number, action: () => void): void => {
        const timer = setTimeout(() => {
          timers.delete(timer);
          action();
        }, milliseconds);
        timers.add(timer);
      };

      const killTree = (): void => {
        const pid = child.pid;
        if (pid === undefined) return;
        if (windows) {
          const taskkill = path.win32.join(
            process.env.SystemRoot ?? 'C:\\Windows',
            'System32',
            'taskkill.exe',
          );
          execFile(taskkill, ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, (error) => {
            if (error && exit === undefined) child.kill();
          });
        } else {
          try {
            process.kill(-pid, 'SIGKILL');
          } catch {
            child.kill('SIGKILL');
          }
        }
      };

      const end = (reason: Error): void => {
        if (ending || settled) return;
        ending = reason;
        if (exit !== undefined) return;
        if (windows) {
          killTree();
        } else {
          child.kill('SIGTERM');
          later(this.timings.graceMs, killTree);
        }
        // Killed and still there: nothing more can be done, and nobody is kept waiting.
        later((windows ? 0 : this.timings.graceMs) + this.timings.afterKillMs, () => finish());
      };

      const onAbort = (): void => end(new CancelledError());

      const finish = (): void => {
        if (settled) return;
        settled = true;
        for (const timer of timers) clearTimeout(timer);
        request.signal?.removeEventListener('abort', onAbort);
        // After the run nothing that is still written is listened to.
        child.stdout?.removeAllListeners('data').destroy();
        child.stderr?.removeAllListeners('data').destroy();
        stderr.end();
        if (ending) {
          const tidy = exit?.code === ExitCode.CANCELLED || exit?.code === ExitCode.SUCCESS;
          if (!tidy && child.pid !== undefined) {
            // What the process started may have outlived it; then what it was writing.
            if (!windows) {
              try {
                process.kill(-child.pid, 'SIGKILL');
              } catch {
                // Nothing is left of the group.
              }
            }
            request.onLeftUntidy?.(child.pid);
          }
          reject(ending);
          return;
        }
        const text = Buffer.concat(stdout).toString('utf8');
        // The pieces are not held beside the text they became.
        stdout.length = 0;
        resolve({ exitCode: exit?.code ?? null, stdout: text, stderrTail: stderrTail.join('\n') });
      };

      child.once('spawn', () => {
        started = true;
      });
      child.once('error', (error) => {
        if (started) return;
        settled = true;
        request.signal?.removeEventListener('abort', onAbort);
        reject(notStarted(request.executable, error));
      });
      child.stdout?.on('data', (chunk: Buffer) => {
        if (ending) return;
        stdoutBytes += chunk.length;
        if (stdoutBytes > request.maxStdoutBytes) {
          stdout.length = 0;
          end(new CfcOutputLimitError(request.maxStdoutBytes));
        } else {
          stdout.push(chunk);
        }
      });
      child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk));
      child.once('exit', (code) => {
        exit = { code };
        later(this.timings.afterExitMs, finish);
      });
      child.once('close', finish);

      // A selection may still be on its way to a process that does not read it: the write fails when the
      // process is gone, and that is no failure of the run.
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(request.stdin);

      request.signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
}

function notStarted(executable: string, error: unknown): CfcProtocolError {
  const detail = error instanceof Error ? error.message : String(error);
  return new CfcProtocolError(`${executable} could not be started (${detail})`, { cause: error });
}
