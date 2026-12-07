import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  boundedCommand,
  CfcExecutor,
  MAX_DOCUMENT_BYTES,
  MAX_VERSION_OUTPUT_BYTES,
  maxStdoutBytes,
} from '../../../src/client/exec/executor';
import {
  CancelledError,
  CfcFailedError,
  CfcProtocolError,
  CfcSchemaError,
} from '../../../src/client/model/errors';
import { DEFAULT_FILTERS, type ConcatCommand } from '../../../src/client/model/options';
import type { ProgressEvent } from '../../../src/client/model/results';
import { FakeRunner, fixture, temporaryDirectory } from '../helpers';

const options = { root: '/work/project', filters: DEFAULT_FILTERS, treeOfSelection: false };
const render: ConcatCommand = {
  name: 'concat',
  options,
  destination: { kind: 'in_result' },
  countTokens: true,
};

describe('executing a command of cfc', () => {
  it('runs the executable with the arguments of the command and returns the typed result', async () => {
    const runner = new FakeRunner(() => ({ stdout: fixture('changes-version.json') }));
    const version = await new CfcExecutor(runner).execute('/opt/cfc', { name: 'version' });
    expect(version.version).toBe('0.8.0');
    expect(runner.requests[0]).toMatchObject({
      executable: '/opt/cfc',
      args: ['version', '--json'],
      maxStdoutBytes: MAX_VERSION_OUTPUT_BYTES,
    });
  });

  it('asks for progress only where somebody listens, and hands the events on', async () => {
    const runner = new FakeRunner((request) => {
      for (const line of fixture('progress-concat.ndjson').split('\n')) request.onStderrLine?.(line);
      return { stdout: fixture('concat-document.json') };
    });
    const executor = new CfcExecutor(runner);
    const events: ProgressEvent[] = [];
    await executor.execute('/opt/cfc', render, { onProgress: (event) => events.push(event) });
    await executor.execute('/opt/cfc', render);
    expect(runner.requests[0]?.args).toContain('--progress');
    expect(runner.requests[1]?.args).not.toContain('--progress');
    expect(events.filter((event) => event.event === 'file').length).toBeGreaterThan(0);
  });

  it('turns the error object into a failure with its kind and the exit code', async () => {
    const runner = new FakeRunner(() => ({ exitCode: 3, stdout: fixture('error-output-too-large.json') }));
    const failed = await new CfcExecutor(runner).execute('/opt/cfc', render).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(CfcFailedError);
    expect(failed).toMatchObject({ exitCode: 3, error: { kind: 'output_too_large', limit: 10 } });
  });

  it('says what a program that is no cfc wrote instead', async () => {
    const runner = new FakeRunner(() => ({
      exitCode: 127,
      stdout: '',
      stderrTail: 'first\nsh: cfc: command not found\n',
    }));
    const run = new CfcExecutor(runner).execute('/opt/cfc', { name: 'version' });
    await expect(run).rejects.toThrow(CfcProtocolError);
    await expect(run).rejects.toThrow(/not JSON .*\(exit code 127\): sh: cfc: command not found/);
  });

  it('does not take a result from a process that failed without saying so', async () => {
    const runner = new FakeRunner(() => ({ exitCode: 1, stdout: fixture('changes-version.json') }));
    await expect(new CfcExecutor(runner).execute('/opt/cfc', { name: 'version' })).rejects.toThrow(
      /exit code 1 and reported no error/,
    );
  });

  it('passes on another schema version as what it is, and a cancellation as a cancellation', async () => {
    const other = new FakeRunner(() => ({ stdout: '{"schema_version":2}' }));
    await expect(new CfcExecutor(other).execute('/opt/cfc', { name: 'version' })).rejects.toBeInstanceOf(
      CfcSchemaError,
    );

    const controller = new AbortController();
    controller.abort();
    const cancelled = new CfcExecutor(new FakeRunner(() => ({}))).execute('/opt/cfc', render, {
      signal: controller.signal,
    });
    await expect(cancelled).rejects.toBeInstanceOf(CancelledError);
  });

  it('never asks for a document larger than what is held in memory', () => {
    expect(boundedCommand(render).maxOutputBytes).toBe(MAX_DOCUMENT_BYTES);
    expect(boundedCommand({ ...render, maxOutputBytes: 8 * 1024 * 1024 }).maxOutputBytes).toBe(
      8 * 1024 * 1024,
    );
    expect(boundedCommand({ ...render, maxOutputBytes: 2 ** 40 }).maxOutputBytes).toBe(MAX_DOCUMENT_BYTES);
    const toFile: ConcatCommand = { ...render, destination: { kind: 'to_file', file: '/tmp/out.txt' } };
    expect(boundedCommand(toFile).maxOutputBytes).toBeUndefined();
    expect(maxStdoutBytes(boundedCommand(render))).toBeGreaterThan(MAX_DOCUMENT_BYTES);
  });

  it('removes the temporary file of a cfc that was killed while it wrote, and no other file', async () => {
    const directory = temporaryDirectory();
    const output = path.join(directory, 'context.md');
    const names = [
      '.context.md.4711.0.tmp',
      '.context.md.4712.0.tmp',
      '.context.md.4711.x.tmp',
      '.other.md.4711.0.tmp',
      'context.md',
    ];
    for (const name of names) fs.writeFileSync(path.join(directory, name), name);
    const runner = new FakeRunner((request) => {
      request.onLeftUntidy?.(4711);
      throw new CancelledError();
    });
    const save: ConcatCommand = { ...render, destination: { kind: 'to_file', file: output } };

    await expect(new CfcExecutor(runner).execute('/opt/cfc', save)).rejects.toBeInstanceOf(CancelledError);

    expect(fs.readdirSync(directory).sort()).toEqual(
      names.filter((name) => name !== '.context.md.4711.0.tmp').sort(),
    );
  });
});
