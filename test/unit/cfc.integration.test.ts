import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CachingBinaryProvider } from '../../src/client/binary/provider';
import { CfcClient } from '../../src/client/client';
import { CfcExecutor } from '../../src/client/exec/executor';
import { Feature } from '../../src/client/model/capabilities';
import { CancelledError, CfcFailedError } from '../../src/client/model/errors';
import { DEFAULT_FILTERS } from '../../src/client/model/options';
import type { ProgressEvent } from '../../src/client/model/results';
import { NodeProcessRunner } from '../../src/client/process/nodeRunner';
import { ContextGenerator, NothingToEmbedError, type ContextRequest } from '../../src/context/generator';
import { ContextScopes } from '../../src/context/scope';
import { temporaryDirectory, testBinary, write } from './helpers';

/*
 * The client and the use cases against a real cfc: the one the build put into bin/ for this
 * machine, or the one CFC_TEST_BINARY names. Skipped where there is neither.
 */
const binary = testBinary();
const git = gitIsInstalled();
/** Whether that cfc can keep to its project (cfc 0.9.0); one that `CFC_TEST_BINARY` names may be older. */
const keeps = binary !== undefined && featuresOf(binary).includes(Feature.KEEP_TO_PROJECT);
/** Symbolic links and pipes are made as on Unix; on Windows a link takes a right a test run need not have. */
const windows = process.platform === 'win32';

function client(): CfcClient {
  const executor = new CfcExecutor(new NodeProcessRunner());
  const environment = { extensionPath: temporaryDirectory(), storagePath: temporaryDirectory() };
  return new CfcClient(new CachingBinaryProvider(executor, () => binary ?? '', environment), executor);
}

function project(): string {
  const root = path.join(temporaryDirectory(), 'project');
  write(root, {
    'README.md': '# Project\n',
    'src/main.rs': 'fn main() {}\n',
    'src/sub/a.txt': 'alpha\n',
    'docs/guide.md': '# Guide\n',
    '.gitignore': '*.log\ntarget/\n.env\n',
    '.env': 'SECRET=1\n',
    'debug.log': 'ignored\n',
    'target/debug/out.txt': 'build output\n',
    'logo.png': '\x89PNG\r\n\x1a\n\0\0\0\0',
  });
  return root;
}

const request = (
  root: string,
  files: string[],
  directories: string[],
  more: Partial<ContextRequest> = {},
): ContextRequest => ({
  scope: { kind: 'selection', root, files, directories },
  filters: DEFAULT_FILTERS,
  alwaysIgnore: [],
  ...more,
});

function repository(): string {
  const root = project();
  const run = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args],
      { cwd: root, stdio: 'pipe' },
    );
  run('init', '-q', '-b', 'main');
  run('add', '.');
  run('commit', '-q', '-m', 'the first commit');
  run('checkout', '-q', '-b', 'work');
  write(root, { 'src/main.rs': 'fn main() { println!("changed"); }\n', 'src/new.rs': 'new\n' });
  fs.rmSync(path.join(root, 'docs', 'guide.md'));
  return root;
}

describe.skipIf(!binary)('a real cfc', () => {
  it('says what it is, and is one the extension works with', async () => {
    const verified = await client().binary();
    expect(verified.version.schemaVersion).toBe(1);
    expect(verified.version.features).toEqual(
      expect.arrayContaining(['files_from', 'include_document', 'progress']),
    );
  });

  it('embeds a selection of files and folders in one run, with the tree of what is embedded', async () => {
    const root = project();
    const events: ProgressEvent[] = [];
    const result = await new ContextGenerator(client()).render(
      request(root, ['README.md'], ['src']),
      undefined,
      {
        onProgress: (event) => events.push(event),
      },
    );
    expect(result.embeddedCount).toBe(3);
    expect(result.tokens?.encoding).toBe('cl100k_base');
    expect(result.document).toContain('fn main() {}');
    expect(result.document).toContain('alpha');
    expect(result.document).toContain('📁 sub');
    // The tree is that of the selection: what was not selected is not listed.
    expect(result.document).not.toContain('guide.md');
    expect(result.document).not.toContain('SECRET');
    expect(events.filter((event) => event.event === 'file')).toHaveLength(3);
  });

  it('respects the ignore files of the repository above its root', async () => {
    const root = project();
    write(root, {
      '.git/HEAD': 'ref: refs/heads/main\n',
      'backend/.env': 'SECRET=2\n',
      'backend/app.py': 'print(1)\n',
    });
    const backend = path.join(root, 'backend');
    const result = await new ContextGenerator(client()).render(
      { scope: { kind: 'directory', root: backend }, filters: DEFAULT_FILTERS, alwaysIgnore: [] },
      undefined,
    );
    expect(result.document).toContain('print(1)');
    expect(result.document).not.toContain('SECRET');
  });

  it('embeds a file that is selected by name although an ignore file names it, and reports a binary one', async () => {
    const root = project();
    const result = await new ContextGenerator(client()).render(
      request(root, ['.env', 'logo.png'], []),
      undefined,
    );
    expect(result.document).toContain('SECRET=1');
    expect(result.files).toEqual([
      expect.objectContaining({
        relativePath: 'logo.png',
        skipped: expect.objectContaining({ reason: 'binary' }) as unknown,
      }),
    ]);
  });

  it('has nothing to embed for an ignored folder, and names it', async () => {
    const root = project();
    const failed = await new ContextGenerator(client())
      .render(request(root, [], ['target']), undefined)
      .catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(NothingToEmbedError);
    expect((failed as NothingToEmbedError).reason.emptyDirectories).toEqual([path.join('project', 'target')]);
  });

  it('leaves an earlier file as it was when there is nothing to embed, and writes no new one', async () => {
    const root = project();
    const directory = temporaryDirectory();
    const earlier = path.join(directory, 'earlier.txt');
    fs.writeFileSync(earlier, 'the document of an earlier run');
    const generator = new ContextGenerator(client());
    await expect(generator.save(request(root, [], ['target']), earlier)).rejects.toBeInstanceOf(
      NothingToEmbedError,
    );
    await expect(
      generator.save(request(root, [], ['target']), path.join(directory, 'new.txt')),
    ).rejects.toBeInstanceOf(NothingToEmbedError);
    expect(fs.readFileSync(earlier, 'utf8')).toBe('the document of an earlier run');
    expect(fs.readdirSync(directory)).toEqual(['earlier.txt']);
  });

  it('does not replace an earlier file by a document that holds markers and no content', async () => {
    const root = project();
    const directory = temporaryDirectory();
    const earlier = path.join(directory, 'earlier.txt');
    fs.writeFileSync(earlier, 'the document of an earlier run');
    const generator = new ContextGenerator(client());
    // Files that are named are in the document whatever they are: a missing one as a marker, without content.
    const named = request(root, ['logo.png', 'no-such-file.txt'], []);
    await expect(generator.save(named, earlier)).rejects.toBeInstanceOf(NothingToEmbedError);
    await expect(generator.save(named, path.join(directory, 'new.txt'))).rejects.toBeInstanceOf(
      NothingToEmbedError,
    );
    expect(fs.readFileSync(earlier, 'utf8')).toBe('the document of an earlier run');
    expect(fs.readdirSync(directory)).toEqual(['earlier.txt']);
  });

  it('does not count the earlier document as a file of the new one, where it lies in the selection', async () => {
    const root = project();
    // A folder that holds nothing for a document but the document of an earlier run, under a name a pattern would read otherwise.
    const earlier = path.join(root, 'out', 'context [1].txt');
    write(root, {
      'out/context [1].txt': 'the document of an earlier run',
      'out/logo.png': '\x89PNG\r\n\x1a\n\0\0\0\0',
    });
    const generator = new ContextGenerator(client());
    await expect(generator.save(request(root, [], ['out']), earlier)).rejects.toBeInstanceOf(
      NothingToEmbedError,
    );
    await expect(
      generator.save(request(root, ['out/context [1].txt'], ['out']), earlier),
    ).rejects.toBeInstanceOf(NothingToEmbedError);
    expect(fs.readFileSync(earlier, 'utf8')).toBe('the document of an earlier run');

    // With a file beside it the document is written, and does not hold the document before it.
    write(root, { 'out/notes.md': '# Notes\n' });
    const result = await generator.save(request(root, [], ['out']), earlier);
    expect(result.embeddedCount).toBe(1);
    expect(fs.readFileSync(earlier, 'utf8')).toContain('# Notes');
    expect(fs.readFileSync(earlier, 'utf8')).not.toContain('the document of an earlier run');
  });

  it('replaces an earlier file by a document that holds a file', async () => {
    const file = path.join(temporaryDirectory(), 'context.txt');
    fs.writeFileSync(file, 'the document of an earlier run');
    const result = await new ContextGenerator(client()).save(
      request(project(), ['README.md', 'logo.png'], []),
      file,
    );
    expect(result.embeddedCount).toBe(1);
    expect(fs.readFileSync(file, 'utf8')).toContain('# Project');
  });

  it('writes a document to a file in the format that was asked for', async () => {
    const root = project();
    const file = path.join(temporaryDirectory(), 'context.md');
    const result = await new ContextGenerator(client()).save(
      request(root, [], ['src'], { filters: { ...DEFAULT_FILTERS, format: 'markdown', includeTree: false } }),
      file,
    );
    expect(result.output).toBe(file);
    expect(result.format).toBe('markdown');
    expect(fs.readFileSync(file, 'utf8')).toContain('```');
  });

  it('gives up on a document beyond the limit, and names the limit', async () => {
    const failed = await new ContextGenerator(client())
      .render(request(project(), [], ['src']), 10)
      .catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(CfcFailedError);
    expect((failed as CfcFailedError).error).toMatchObject({ kind: 'output_too_large', limit: 10 });
    expect((failed as CfcFailedError).exitCode).toBe(3);
  });

  it('takes a file name with blanks, quotes and a line feed as it is', async () => {
    const root = project();
    const name = process.platform === 'win32' ? 'a b & c.txt' : 'a b "$(id)"\n; c.txt';
    write(root, { [name]: 'odd name\n' });
    const result = await new ContextGenerator(client()).render(request(root, [name], []), undefined);
    expect(result.embeddedCount).toBe(1);
    expect(result.document).toContain('odd name');
  });

  it('chooses the root of a workspace folder below its repository, and runs there', async () => {
    const root = project();
    write(root, { '.git/HEAD': 'ref: refs/heads/main\n', 'backend/src/app.py': 'print(1)\n' });
    const backend = path.join(root, 'backend');
    const resolution = await new ContextScopes().ofSelection(
      [{ path: path.join(backend, 'src'), isDirectory: true }],
      [backend],
    );
    if (resolution.kind !== 'resolved') throw new Error(resolution.kind);
    const result = await new ContextGenerator(client()).render(
      { scope: resolution.scope, filters: DEFAULT_FILTERS, alwaysIgnore: [] },
      undefined,
    );
    expect(result.root).toBe(backend);
    expect(result.files).toEqual([]);
    expect(result.document).toContain(path.join('backend', 'src', 'app.py'));
  });
});

describe.skipIf(!binary)('a real cfc, with a budget of tokens', () => {
  it('makes the document of the files that fit and counts those that do not', async () => {
    const root = project();
    write(root, { 'big.txt': 'word '.repeat(4000) });
    const result = await new ContextGenerator(client()).render(
      { scope: { kind: 'directory', root }, filters: DEFAULT_FILTERS, alwaysIgnore: [], tokenBudget: 300 },
      undefined,
    );
    expect(result.tokenBudget).toBe(300);
    expect(result.tokens?.count).toBeLessThanOrEqual(300);
    expect(result.overBudgetCount).toBeGreaterThanOrEqual(1);
    // What a budget left out is counted, not listed.
    expect(result.files.every((file) => file.skipped?.reason !== 'over_budget')).toBe(true);
    expect(result.document).not.toContain('word word');
  });

  it('says that a budget is too small for the document even without a file', async () => {
    const failed = await new ContextGenerator(client())
      .render(
        {
          scope: { kind: 'directory', root: project() },
          filters: DEFAULT_FILTERS,
          alwaysIgnore: [],
          tokenBudget: 3,
        },
        undefined,
      )
      .catch((error: unknown) => error);
    expect((failed as CfcFailedError).error).toMatchObject({
      kind: 'token_budget_too_small',
      tokenBudget: 3,
    });
    expect((failed as CfcFailedError).error.tokensNeeded).toBeGreaterThan(3);
  });
});

describe.skipIf(!binary || !git)('a real cfc, in a git repository', () => {
  const changed = (root: string, more: Partial<ContextRequest> = {}): ContextRequest => ({
    scope: { kind: 'directory', root },
    filters: DEFAULT_FILTERS,
    alwaysIgnore: [],
    changed: { diff: false },
    ...more,
  });

  it('embeds the files that differ from the last commit and the new ones, and counts the deleted', async () => {
    const result = await new ContextGenerator(client()).render(changed(repository()), undefined);
    expect(result.embeddedCount).toBe(2);
    expect(result.deletedCount).toBe(1);
    expect(result.document).toContain('println!("changed")');
    expect(result.document).not.toContain('# Project');
    expect(result.files.map((file) => [file.relativePath, file.change?.kind])).toEqual([
      ['docs/guide.md', 'deleted'],
    ]);
  });

  it('adds the diff when asked, and tells the changes from a branch', async () => {
    const root = repository();
    const withDiff = await new ContextGenerator(client()).render(
      changed(root, { changed: { since: 'main', diff: true } }),
      undefined,
    );
    expect(withDiff.document).toContain('diff --git');
    const without = await new ContextGenerator(client()).render(
      changed(root, { changed: { since: 'main', diff: false } }),
      undefined,
    );
    expect(without.document).not.toContain('diff --git');
  });

  it('says that nothing has changed, and that a revision names no commit', async () => {
    const root = repository();
    execFileSync('git', ['checkout', '-q', '--', '.'], { cwd: root });
    fs.rmSync(path.join(root, 'src', 'new.rs'));
    await expect(new ContextGenerator(client()).render(changed(root), undefined)).rejects.toMatchObject({
      reason: { changed: { diff: false } },
    });

    const failed = await new ContextGenerator(client())
      .render(changed(root, { changed: { since: 'no-such-branch', diff: false } }), undefined)
      .catch((error: unknown) => error);
    expect((failed as CfcFailedError).error.kind).toBe('invalid_revision');
  });

  it('does not read a revision as an option of git', async () => {
    const root = repository();
    const marker = path.join(root, 'pwned');
    const failed = await new ContextGenerator(client())
      .render(changed(root, { changed: { since: `--output=${marker}`, diff: false } }), undefined)
      .catch((error: unknown) => error);
    expect((failed as CfcFailedError).error.kind).toBe('invalid_revision');
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('says that a folder is in no repository', async () => {
    const failed = await new ContextGenerator(client())
      .render(changed(project()), undefined)
      .catch((error: unknown) => error);
    expect((failed as CfcFailedError).error.kind).toBe('git');
  });
});

describe.skipIf(!binary)('cancelling a real cfc', () => {
  /** A project large enough for a run to be under way when it is cancelled. */
  function largeProject(): string {
    const root = path.join(temporaryDirectory(), 'large');
    const content = 'y'.repeat(2048) + '\n';
    for (let directory = 0; directory < 40; directory++) {
      fs.mkdirSync(path.join(root, `d${directory}`), { recursive: true });
      for (let file = 0; file < 150; file++)
        fs.writeFileSync(path.join(root, `d${directory}`, `f${file}.txt`), content);
    }
    return root;
  }

  it('ends it while it writes a file, and leaves no file and no temporary file behind', async () => {
    const root = largeProject();
    const directory = temporaryDirectory();
    const file = path.join(directory, 'context.txt');
    const controller = new AbortController();
    const started = Date.now();
    const run = new ContextGenerator(client()).save(
      { scope: { kind: 'directory', root }, filters: DEFAULT_FILTERS, alwaysIgnore: [] },
      file,
      {
        signal: controller.signal,
        // Cancelled when the document is being written, which the first file of it says.
        onProgress: (event) => event.event === 'file' && controller.abort(),
      },
    );
    await expect(run).rejects.toBeInstanceOf(CancelledError);
    expect(fs.readdirSync(directory)).toEqual([]);
    // Ended by being asked (on Unix) or killed at once (on Windows), not by waiting out the grace period.
    expect(Date.now() - started).toBeLessThan(8_000);
  });

  it('keeps the earlier file when a run that would replace it is cancelled', async () => {
    const root = largeProject();
    const directory = temporaryDirectory();
    const file = path.join(directory, 'context.txt');
    fs.writeFileSync(file, 'the document of an earlier run');
    const controller = new AbortController();
    let planned = false;
    const run = new ContextGenerator(client()).save(
      { scope: { kind: 'directory', root }, filters: DEFAULT_FILTERS, alwaysIgnore: [] },
      file,
      {
        signal: controller.signal,
        onProgress: (event) => {
          // The plan that comes first reports no file; the run that follows does.
          if (event.event === 'file') {
            planned = true;
            controller.abort();
          }
        },
      },
    );
    await expect(run).rejects.toBeInstanceOf(CancelledError);
    expect(planned).toBe(true);
    expect(fs.readdirSync(directory)).toEqual(['context.txt']);
    expect(fs.readFileSync(file, 'utf8')).toBe('the document of an earlier run');
  });
});

// The tests below are skipped for a cfc that cannot keep to its project, which only a cfc CFC_TEST_BINARY names
// may be. The bundled one has to say that it can: without this, a release that lost the feature, or a cfc that
// does not answer, would skip them all and fail nothing.
describe.skipIf(!binary || process.env.CFC_TEST_BINARY)('the bundled cfc', () => {
  it('says that it can keep to its project', () => {
    expect(featuresOf(binary ?? '')).toContain(Feature.KEEP_TO_PROJECT);
    expect(keeps).toBe(true);
  });
});

describe.skipIf(!keeps)('a real cfc that keeps to its project', () => {
  const kept = { keepToProject: true };

  /** A project somebody else made: links that lead out of it, one that stays inside, and a pipe. */
  function prepared(): { root: string; elsewhere: string } {
    const root = project();
    const elsewhere = path.join(path.dirname(root), 'elsewhere');
    write(elsewhere, { 'credentials.txt': 'KEY=not-of-the-project\n', 'more/deep.txt': 'deep-outside\n' });
    fs.symlinkSync(path.join('..', 'elsewhere', 'credentials.txt'), path.join(root, 'notes.txt'));
    fs.symlinkSync(path.join('..', '..', 'elsewhere', 'credentials.txt'), path.join(root, 'src', 'also.txt'));
    fs.symlinkSync(path.join('..', 'elsewhere', 'more'), path.join(root, 'shared'));
    fs.symlinkSync(path.join('src', 'main.rs'), path.join(root, 'inside.rs'));
    execFileSync('mkfifo', [path.join(root, 'pipe')]);
    return { root, elsewhere };
  }

  const directory = (root: string, more: Partial<ContextRequest> = {}): ContextRequest => ({
    scope: { kind: 'directory', root },
    filters: DEFAULT_FILTERS,
    alwaysIgnore: [],
    ...more,
  });

  it.skipIf(windows)(
    'reads a link wherever it leads when it is not asked to keep to the project',
    async () => {
      const { root } = prepared();
      // Without the pipe: a run that is not asked to keep to the project opens it, and waits.
      fs.rmSync(path.join(root, 'pipe'));
      const result = await new ContextGenerator(client()).render(directory(root), undefined);
      expect(result.document).toContain('KEY=not-of-the-project');
    },
  );

  it.skipIf(windows)(
    'reads no link that leads out of the project and no pipe, and names each with its reason',
    async () => {
      const { root } = prepared();
      const result = await new ContextGenerator(client()).render(directory(root, kept), undefined);
      expect(result.document).toContain('fn main() {}');
      expect(result.document).not.toContain('not-of-the-project');
      expect(result.document).not.toContain('deep-outside');
      const reasons = new Map(result.files.map((file) => [file.relativePath, file.skipped?.reason]));
      expect(Object.fromEntries(reasons)).toMatchObject({
        'notes.txt': 'link_out_of_project',
        'src/also.txt': 'link_out_of_project',
        shared: 'link_out_of_project',
        pipe: 'special_file',
      });
      // A link that stays in the project is a file of it: embedded, and so not among the files that are named.
      expect(reasons.has('inside.rs')).toBe(false);
      expect(result.document).toContain('inside.rs');
    },
  );

  it.skipIf(windows)('does so for a selected folder as well, and estimates as it runs', async () => {
    const { root } = prepared();
    const generator = new ContextGenerator(client());
    const selected = request(root, ['README.md'], ['src'], kept);
    const result = await generator.render(selected, undefined);
    expect(result.embeddedCount).toBe(3);
    expect(result.document).not.toContain('not-of-the-project');
    expect(result.files).toEqual([
      expect.objectContaining({
        relativePath: 'src/also.txt',
        skipped: expect.objectContaining({ reason: 'link_out_of_project' }) as unknown,
      }),
    ]);
    expect(await generator.estimate(selected)).toBeGreaterThan(0);
  });

  it.skipIf(windows)('fails for a link out of the project or a pipe that is selected by name', async () => {
    const { root } = prepared();
    const generator = new ContextGenerator(client());
    for (const [name, kind] of [
      ['notes.txt', 'outside_project'],
      ['pipe', 'not_a_file'],
    ] as const) {
      const failed = await generator
        .render(request(root, ['README.md', name], [], kept), undefined)
        .catch((error: unknown) => error);
      expect(failed, name).toBeInstanceOf(CfcFailedError);
      expect((failed as CfcFailedError).error, name).toMatchObject({ kind, path: path.join(root, name) });
    }
  });

  it.skipIf(windows)(
    'does not write the document through a link of the project that leads out of it',
    async () => {
      const { root, elsewhere } = prepared();
      const generator = new ContextGenerator(client());
      const target = path.join(elsewhere, 'profile.txt');
      const link = path.join(root, 'context.txt');
      fs.symlinkSync(path.join('..', 'elsewhere', 'profile.txt'), link);
      // Where the link leads to nothing, and where it leads to a file that would be replaced.
      for (const earlier of [undefined, 'a file of the user']) {
        if (earlier !== undefined) fs.writeFileSync(target, earlier);
        const failed = await generator.save(directory(root, kept), link).catch((error: unknown) => error);
        expect(failed).toBeInstanceOf(CfcFailedError);
        expect((failed as CfcFailedError).error).toMatchObject({
          kind: 'outside_project',
          path: link,
          pathIsOutput: true,
        });
        expect(fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : undefined).toBe(earlier);
      }
      expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);

      // A file outside of the project is where its user wants the document: written as ever.
      const outside = path.join(temporaryDirectory(), 'context.txt');
      const result = await generator.save(directory(root, kept), outside);
      expect(result.embeddedCount).toBeGreaterThan(0);
      expect(fs.readFileSync(outside, 'utf8')).not.toContain('not-of-the-project');
    },
  );

  it('leaves the data of a repository aside where it is named, and embeds the rest', async () => {
    const root = project();
    write(root, { '.git/config': '[remote "origin"]\n\turl = https://token@example.com/repo.git\n' });
    const result = await new ContextGenerator(client()).render(
      request(root, ['.git/config', 'README.md'], [], kept),
      undefined,
    );
    expect(result.document).toContain('# Project');
    expect(result.document).not.toContain('token@example.com');
    expect(result.files).toEqual([
      expect.objectContaining({
        relativePath: '.git/config',
        size: undefined,
        skipped: expect.objectContaining({ reason: 'vcs_metadata' }) as unknown,
      }),
    ]);
  });

  it('embeds the files of a project that holds nothing of all that as a run without the option does', async () => {
    const root = project();
    const generator = new ContextGenerator(client());
    const usual = await generator.render(directory(root), undefined);
    const keeping = await generator.render(directory(root, kept), undefined);
    expect(keeping.embeddedCount).toBe(usual.embeddedCount);
    expect(keeping.files).toEqual(usual.files);
    expect(keeping.document).toContain('fn main() {}');
    expect(keeping.document).not.toContain('SECRET');
  });
});

/** What a cfc says it can do; nothing, if it does not say. */
function featuresOf(executable: string): string[] {
  try {
    const said = JSON.parse(execFileSync(executable, ['version', '--json'], { encoding: 'utf8' })) as {
      features?: string[];
    };
    return said.features ?? [];
  } catch {
    return [];
  }
}

function gitIsInstalled(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}
