import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach } from 'vitest';
import { CancelledError } from '../../src/client/model/errors';
import type { ProcessRequest, ProcessResult, ProcessRunner } from '../../src/client/process/runner';

export const REPOSITORY_ROOT = path.resolve(__dirname, '..', '..');

/** An output of a real cfc, as `test/fixtures/capture.sh` saved it. */
export function fixture(name: string): string {
  return fs.readFileSync(path.join(REPOSITORY_ROOT, 'test', 'fixtures', 'cfc', name), 'utf8');
}

const temporary: string[] = [];

afterEach(() => {
  for (const directory of temporary.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

/** A directory of its own for a test, removed after it. Its path has no link in it. */
export function temporaryDirectory(): string {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cfc-vscode-test-')));
  temporary.push(directory);
  return directory;
}

/** Writes files below a directory: `{ 'src/main.rs': 'fn main() {}\n' }`. */
export function write(directory: string, files: Record<string, string>): void {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(directory, ...name.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

/**
 * The cfc the tests run: the one `CFC_TEST_BINARY` names, else the one the build put into bin/
 * for this machine; `undefined` where there is neither (a platform no cfc is pinned for).
 */
export function testBinary(): string | undefined {
  const named = process.env.CFC_TEST_BINARY;
  if (named) return named;
  const bundled = path.join(REPOSITORY_ROOT, 'bin', process.platform === 'win32' ? 'cfc.exe' : 'cfc');
  return fs.existsSync(bundled) ? bundled : undefined;
}

/** A process runner that answers from a script instead of starting anything, and records what it was asked. */
export class FakeRunner implements ProcessRunner {
  readonly requests: ProcessRequest[] = [];

  constructor(
    private readonly answer: (
      request: ProcessRequest,
    ) => Partial<ProcessResult> | Promise<Partial<ProcessResult>>,
  ) {}

  async run(request: ProcessRequest): Promise<ProcessResult> {
    this.requests.push(request);
    if (request.signal?.aborted) throw new CancelledError();
    return { exitCode: 0, stdout: '', stderrTail: '', ...(await this.answer(request)) };
  }
}
