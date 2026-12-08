import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CancelledError, CfcOutputLimitError, CfcProtocolError } from '../../../src/client/model/errors';
import { NodeProcessRunner, type Timings } from '../../../src/client/process/nodeRunner';
import type { ProcessRequest } from '../../../src/client/process/runner';
import { temporaryDirectory } from '../helpers';

/**
 * Short where a test waits a period out (a process that ignores the request to end is killed after
 * the grace period; one whose output stays open is given up after the exit period), and long
 * enough everywhere else that a slow machine does not run into them.
 */
const QUICK: Timings = { graceMs: 300, afterKillMs: 10_000, afterExitMs: 300 };

/** A run of Node itself with a script: a process that behaves the same on every system. */
function node(script: string, more: Partial<ProcessRequest> = {}): ProcessRequest {
  return { executable: process.execPath, args: ['-e', script], maxStdoutBytes: 1024 * 1024, ...more };
}

/** Resolves when the process has written `ready` to standard error: a test waits for the process, not for a time. */
function whenReady(): { onStderrLine: (line: string) => void; ready: Promise<void> } {
  let resolve!: () => void;
  const ready = new Promise<void>((done) => (resolve = done));
  return { onStderrLine: (line) => line === 'ready' && resolve(), ready };
}

const unix = process.platform !== 'win32';

describe('running a process', () => {
  it('hands the arguments over as they are and the selection on standard input', async () => {
    const script = `
      let input = '';
      process.stdin.on('data', (chunk) => (input += chunk));
      process.stdin.on('end', () => process.stdout.write(JSON.stringify({ args: process.argv.slice(1), input })));
    `;
    const args = ['$(touch pwned)', '; rm -rf /', 'a b', '--', '`id`', '"quoted"', '%PATH%'];
    const result = await new NodeProcessRunner().run({
      ...node(script),
      args: ['-e', script, ...args],
      stdin: Buffer.from('src\0docs/a b.md\0'),
    });
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ args, input: 'src\0docs/a b.md\0' });
  });

  it('reports the lines of standard error while the process runs, and the exit code', async () => {
    const lines: string[] = [];
    const result = await new NodeProcessRunner().run(
      node(`console.error('one'); console.error('two'); process.stdout.write('out'); process.exitCode = 3;`, {
        onStderrLine: (line) => lines.push(line),
      }),
    );
    expect(lines).toEqual(['one', 'two']);
    expect(result).toEqual({ exitCode: 3, stdout: 'out', stderrTail: 'one\ntwo' });
  });

  it('fails when the executable cannot be started', async () => {
    const missing = path.join(temporaryDirectory(), 'no-such-cfc');
    await expect(
      new NodeProcessRunner().run({ executable: missing, args: [], maxStdoutBytes: 10 }),
    ).rejects.toThrow(CfcProtocolError);
  });

  it('ends a process that writes more than it may, and does not keep what it wrote', async () => {
    const run = new NodeProcessRunner(QUICK).run(
      node(`setInterval(() => process.stdout.write('x'.repeat(65536)), 1);`, { maxStdoutBytes: 100_000 }),
    );
    await expect(run).rejects.toBeInstanceOf(CfcOutputLimitError);
  });

  it('does not start a process for a request that is already cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      new NodeProcessRunner().run(node(`process.exit(0)`, { signal: controller.signal })),
    ).rejects.toBeInstanceOf(CancelledError);
  });
});

describe('cancelling a process', () => {
  it.runIf(unix)('asks it to end, and a process that tidies up is not reported as left untidy', async () => {
    const controller = new AbortController();
    const { onStderrLine, ready } = whenReady();
    const untidy: number[] = [];
    const run = new NodeProcessRunner({ graceMs: 30_000, afterKillMs: 30_000, afterExitMs: 30_000 }).run(
      node(
        `process.on('SIGTERM', () => process.exit(130)); setInterval(() => {}, 1000); console.error('ready');`,
        {
          signal: controller.signal,
          onStderrLine,
          onLeftUntidy: (pid) => untidy.push(pid),
        },
      ),
    );
    await ready;
    controller.abort();
    await expect(run).rejects.toBeInstanceOf(CancelledError);
    expect(untidy).toEqual([]);
  });

  it('kills a process that does not end when asked, with what it started, and says that it could not tidy up', async () => {
    const directory = temporaryDirectory();
    const pidFile = path.join(directory, 'child.pid');
    // A process that ignores the request to end, and a child of its own that would outlive it.
    const script = `
      const { spawn } = require('node:child_process');
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
      require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));
      process.on('SIGTERM', () => {});
      setInterval(() => {}, 1000);
      console.error('ready');
    `;
    const controller = new AbortController();
    const { onStderrLine, ready } = whenReady();
    const untidy: number[] = [];
    const run = new NodeProcessRunner(QUICK).run(
      node(script, { signal: controller.signal, onStderrLine, onLeftUntidy: (pid) => untidy.push(pid) }),
    );
    await ready;
    controller.abort();
    await expect(run).rejects.toBeInstanceOf(CancelledError);
    expect(untidy).toHaveLength(1);

    const child = Number(fs.readFileSync(pidFile, 'utf8'));
    await expect.poll(() => isAlive(child), { timeout: 15_000 }).toBe(false);
  });

  it('stays a cancellation when the process had ended by itself a moment before', async () => {
    const controller = new AbortController();
    const untidy: number[] = [];
    const pidFile = path.join(temporaryDirectory(), 'pid');
    // The process exits, but its output stays open for a while: the run is still under way when it is cancelled.
    // The test waits for the exit itself, not for a time by which it should have happened.
    const script = `
      const { spawn } = require('node:child_process');
      spawn(process.execPath, ['-e', 'setTimeout(() => {}, 4000)'], { stdio: 'inherit', detached: true }).unref();
      process.stdout.write('{}');
      require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
      process.exit(0);
    `;
    const run = new NodeProcessRunner({ graceMs: 30_000, afterKillMs: 30_000, afterExitMs: 30_000 }).run(
      node(script, { signal: controller.signal, onLeftUntidy: (pid) => untidy.push(pid) }),
    );
    await expect
      .poll(() => fs.existsSync(pidFile) && !isAlive(Number(fs.readFileSync(pidFile, 'utf8'))), {
        timeout: 15_000,
        interval: 20,
      })
      .toBe(true);
    controller.abort();
    await expect(run).rejects.toBeInstanceOf(CancelledError);
    // It exited with 0: it wrote what it had to write, and nothing is to be removed.
    expect(untidy).toEqual([]);
  });
});

describe('a process that has exited', () => {
  it('has ended, whoever still holds its output', async () => {
    // The child inherits the pipes and outlives its parent by far.
    const script = `
      const { spawn } = require('node:child_process');
      spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'inherit', detached: true }).unref();
      process.stdout.write('answer');
      process.exit(0);
    `;
    const started = Date.now();
    const result = await new NodeProcessRunner(QUICK).run(node(script));
    expect(result).toMatchObject({ exitCode: 0, stdout: 'answer' });
    // Well before the child lets go of the pipes.
    expect(Date.now() - started).toBeLessThan(20_000);
  });
});

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
