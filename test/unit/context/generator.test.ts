import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ExecuteOptions } from '../../../src/client/exec/executor';
import { DEFAULT_FILTERS, type ConcatCommand, type PlanCommand } from '../../../src/client/model/options';
import type { ConcatResult, FileEntry, PlanResult, ProgressEvent } from '../../../src/client/model/results';
import {
  ContextGenerator,
  exactly,
  NothingToEmbedError,
  optionsOf,
  type ContextRequest,
} from '../../../src/context/generator';
import * as Presentation from '../../../src/presentation/presentation';
import { temporaryDirectory } from '../helpers';

const selection: ContextRequest = {
  scope: { kind: 'selection', root: '/work/project', files: ['README.md'], directories: ['src'] },
  filters: DEFAULT_FILTERS,
  alwaysIgnore: ['*.snap'],
};
const directory: ContextRequest = { ...selection, scope: { kind: 'directory', root: '/work/project' } };

const entry = (relativePath: string, reason?: string): FileEntry => ({
  relativePath,
  displayPath: `project/${relativePath}`,
  inDocument: reason === undefined,
  skipped: reason === undefined ? undefined : { reason: reason as never, wireReason: reason },
});

function concatResult(more: Partial<ConcatResult> = {}): ConcatResult {
  return {
    root: '/work/project',
    format: 'plain',
    bytes: 100,
    embeddedCount: 1,
    skippedCount: 0,
    files: [],
    warnings: [],
    document: 'the document',
    overBudgetCount: 0,
    deletedCount: 0,
    ...more,
  };
}

function planResult(more: Partial<PlanResult> = {}): PlanResult {
  return {
    root: '/work/project',
    format: 'plain',
    estimatedBytes: 1234,
    totalBytes: 1000,
    selectedCount: 1,
    leftOutCount: 0,
    files: [],
    warnings: [],
    overBudgetCount: 0,
    ...more,
  };
}

/** A client that answers with given results and records the commands; a concat into a file writes it, as cfc does. */
class FakeClient {
  readonly commands: (ConcatCommand | PlanCommand)[] = [];
  /** What every concat reports while it runs. */
  progress: ProgressEvent[] = [];

  constructor(
    private readonly concatAnswer: ConcatResult = concatResult(),
    private readonly planAnswer: PlanResult = planResult(),
  ) {}

  concat(command: ConcatCommand, options?: ExecuteOptions): Promise<ConcatResult> {
    this.commands.push(command);
    for (const event of this.progress) options?.onProgress?.(event);
    if (command.destination.kind === 'to_file') fs.writeFileSync(command.destination.file, 'a document');
    const keep = options?.keep ?? (() => true);
    return Promise.resolve({ ...this.concatAnswer, files: this.concatAnswer.files.filter(keep) });
  }

  plan(command: PlanCommand, options?: ExecuteOptions): Promise<PlanResult> {
    this.commands.push(command);
    const keep = options?.keep ?? (() => true);
    return Promise.resolve({ ...this.planAnswer, files: this.planAnswer.files.filter(keep) });
  }
}

describe('the options of a request', () => {
  it('names the files and folders of a selection as they are, and asks for the tree of the selection', () => {
    expect(optionsOf(selection)).toEqual({
      root: '/work/project',
      files: ['README.md', 'src'],
      filters: { ...DEFAULT_FILTERS, ignorePatterns: ['*.snap'] },
      treeOfSelection: true,
      changed: undefined,
      tokenBudget: undefined,
      keepToProject: undefined,
    });
  });

  it('restricts nothing for a directory, and leaves the scope of its tree to cfc', () => {
    expect(optionsOf(directory)).toMatchObject({ files: undefined, treeOfSelection: false });
  });

  it('asks for no scope of a tree that is switched off', () => {
    const request = { ...selection, filters: { ...DEFAULT_FILTERS, includeTree: false } };
    expect(optionsOf(request).treeOfSelection).toBe(false);
  });

  it('puts the patterns that are always ignored before those of the filters, each once', () => {
    const request = {
      ...directory,
      alwaysIgnore: ['.git', '*.log'],
      filters: { ...DEFAULT_FILTERS, ignorePatterns: ['*.log', 'tmp/'] },
    };
    expect(optionsOf(request).filters.ignorePatterns).toEqual(['.git', '*.log', 'tmp/']);
  });

  it('carries the changed files, the budget, and that the run keeps to the project', () => {
    const request = { ...directory, changed: { since: 'main', diff: true }, tokenBudget: 100_000 };
    expect(optionsOf(request)).toMatchObject({
      changed: { since: 'main', diff: true },
      tokenBudget: 100_000,
    });
  });
});

describe('a document for the clipboard', () => {
  it('is asked for in the result, with its tokens and the limit, and lists what was skipped but not what a budget left out', async () => {
    const files = [entry('a.rs'), entry('logo.png', 'binary'), entry('big.sql', 'over_budget')];
    const client = new FakeClient(
      concatResult({ document: 'text', files, skippedCount: 2, overBudgetCount: 1 }),
    );
    const result = await new ContextGenerator(client).render(selection, 8_000_000);
    expect(client.commands).toEqual([
      {
        name: 'concat',
        options: optionsOf(selection),
        destination: { kind: 'in_result' },
        countTokens: true,
        maxOutputBytes: 8_000_000,
      },
    ]);
    expect(result.files.map((file) => file.relativePath)).toEqual(['logo.png']);
    expect(result.overBudgetCount).toBe(1);
  });

  it('is no document if cfc answers without one: that is not what was asked for', async () => {
    const client = new FakeClient(concatResult({ document: undefined }));
    await expect(new ContextGenerator(client).render(selection, undefined)).rejects.toThrow(
      /lacks the field 'document'/,
    );
  });

  it('is not handed out without the content of a file, and says which folders are ignored', async () => {
    const client = new FakeClient(
      concatResult({
        embeddedCount: 0,
        skippedCount: 1,
        document: 'a header',
        files: [entry('target', 'ignored')],
      }),
    );
    const failed = await new ContextGenerator(client)
      .render(selection, undefined)
      .catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(NothingToEmbedError);
    expect((failed as NothingToEmbedError).reason).toEqual({
      emptyDirectories: ['project/target'],
      ignoreFilesAbove: [],
      tokenBudget: undefined,
      changed: undefined,
    });
  });

  it('says that an ignore file above hides everything, or that nothing fits the budget', async () => {
    const warnings = [
      {
        kind: 'ignored_from_above' as const,
        wireKind: 'ignored_from_above',
        message: '',
        path: '/home/me/.gitignore',
      },
    ];
    const hidden = new ContextGenerator(new FakeClient(concatResult({ embeddedCount: 0, warnings })));
    await expect(hidden.render(directory, undefined)).rejects.toMatchObject({
      reason: { ignoreFilesAbove: ['/home/me/.gitignore'] },
    });

    const tight = new ContextGenerator(
      new FakeClient(
        concatResult({ embeddedCount: 0, skippedCount: 3, overBudgetCount: 3, tokenBudget: 50 }),
      ),
    );
    await expect(tight.render({ ...directory, tokenBudget: 50 }, undefined)).rejects.toMatchObject({
      reason: { tokenBudget: 50 },
    });
  });

  it('of the changed files is worth having without a file, as long as something has changed', async () => {
    const changed = { ...directory, changed: { diff: false } };
    const deleted = new ContextGenerator(
      new FakeClient(
        concatResult({ embeddedCount: 0, skippedCount: 1, deletedCount: 1, document: 'changes' }),
      ),
    );
    expect((await deleted.render(changed, undefined)).document).toBe('changes');

    const nothing = new ContextGenerator(new FakeClient(concatResult({ embeddedCount: 0, skippedCount: 0 })));
    await expect(nothing.render(changed, undefined)).rejects.toMatchObject({
      reason: { changed: { diff: false } },
    });
  });
});

describe('a document in a file', () => {
  it('is written at once where there is no earlier file, without a plan', async () => {
    const file = path.join(temporaryDirectory(), 'context.txt');
    const client = new FakeClient();
    await new ContextGenerator(client).save(selection, file);
    expect(client.commands.map((command) => command.name)).toEqual(['concat']);
    expect(client.commands[0]).toMatchObject({
      destination: { kind: 'to_file', file },
      maxOutputBytes: undefined,
    });
    expect(fs.existsSync(file)).toBe(true);
  });

  it('that turns out to hold no file is removed again where it replaced nothing', async () => {
    const file = path.join(temporaryDirectory(), 'context.txt');
    const client = new FakeClient(concatResult({ embeddedCount: 0 }));
    await expect(new ContextGenerator(client).save(selection, file)).rejects.toBeInstanceOf(
      NothingToEmbedError,
    );
    expect(fs.existsSync(file)).toBe(false);
  });

  it('never replaces an earlier file by a document without the content of a file: the run is made without writing first', async () => {
    const file = path.join(temporaryDirectory(), 'context.txt');
    fs.writeFileSync(file, 'the document of an earlier run');
    // Files that were named and are binary or unreadable: the document would hold their markers and nothing else.
    const markers = concatResult({
      embeddedCount: 0,
      skippedCount: 2,
      files: [entry('logo.png', 'binary'), entry('gone.txt', 'unreadable')],
    });
    const client = new FakeClient(markers);
    await expect(new ContextGenerator(client).save(selection, file)).rejects.toBeInstanceOf(
      NothingToEmbedError,
    );
    expect(client.commands).toMatchObject([{ name: 'concat', destination: { kind: 'measure' } }]);
    expect(fs.readFileSync(file, 'utf8')).toBe('the document of an earlier run');
  });

  it('replaces an earlier file when the document holds a file, with the run that was measured', async () => {
    const file = path.join(temporaryDirectory(), 'context.txt');
    fs.writeFileSync(file, 'the document of an earlier run');
    const client = new FakeClient();
    await new ContextGenerator(client).save(selection, file);
    expect(client.commands).toMatchObject([
      { name: 'concat', destination: { kind: 'measure' }, options: optionsOf(selection) },
      { name: 'concat', destination: { kind: 'to_file', file }, options: optionsOf(selection) },
    ]);
    expect(fs.readFileSync(file, 'utf8')).toBe('a document');
  });
});

describe('the run before a file is replaced', () => {
  const existing = (name: string): string => {
    const file = path.join(temporaryDirectory(), name);
    fs.writeFileSync(file, 'the document of an earlier run');
    return file;
  };

  it('counts no tokens, and its progress moves no bar', async () => {
    const events: ProgressEvent[] = [];
    const client = new FakeClient();
    client.progress = [{ event: 'file', index: 1, total: 2, displayPath: 'project/a.rs', bytes: 10 }];
    await new ContextGenerator(client).save(selection, existing('context.txt'), {
      onProgress: (event) => events.push(event),
    });
    expect(client.commands).toMatchObject([
      { destination: { kind: 'measure' }, countTokens: false },
      { destination: { kind: 'to_file' }, countTokens: true },
    ]);
    expect(events.map((event) => event.event === 'file' && event.preliminary)).toEqual([true, undefined]);
    expect(events.map((event) => Presentation.progress(event)?.fraction)).toEqual([undefined, 0.5]);
  });

  it('leaves the file that is going to be written out, as the run that writes does', async () => {
    const root = temporaryDirectory();
    const target = path.join(root, 'out', 'context [1].txt');
    fs.mkdirSync(path.dirname(target));
    fs.writeFileSync(target, 'the document of an earlier run');
    const request: ContextRequest = {
      ...selection,
      scope: { kind: 'selection', root, files: ['README.md', 'out/context [1].txt'], directories: ['out'] },
    };
    const client = new FakeClient();
    await new ContextGenerator(client).save(request, target);
    const [measure, write] = client.commands;
    // Not as a file that was named (cfc would embed it whatever is ignored), and ignored as exactly that path.
    expect(measure?.options.files).toEqual(['README.md', 'out']);
    expect(measure?.options.filters.ignorePatterns).toEqual(['*.snap', '/out/context \\[1\\].txt']);
    // The run that writes is the run that was asked for: cfc leaves its output file out itself.
    expect(write?.options).toEqual(optionsOf(request));
  });

  it('ignores nothing for a file outside of the project', async () => {
    const client = new FakeClient();
    await new ContextGenerator(client).save(selection, existing('context.txt'));
    expect(client.commands[0]?.options).toEqual(optionsOf(selection));
  });

  it('writes a path as a pattern that matches that path alone', () => {
    expect(exactly('out/context.txt')).toBe('/out/context.txt');
    expect(exactly('a*b/[x]?.md')).toBe('/a\\*b/\\[x\\]\\?.md');
    expect(exactly('back\\slash ')).toBe('/back\\\\slash\\ ');
    expect(exactly('!important')).toBe('/!important');
  });
});

describe('a request that keeps to the project', () => {
  it('has every run it is made of keep to it: the estimate, the document, and both runs of a save', async () => {
    const keeping: ContextRequest = { ...selection, keepToProject: true };
    const client = new FakeClient();
    const generator = new ContextGenerator(client);
    const file = path.join(temporaryDirectory(), 'context.txt');
    fs.writeFileSync(file, 'the document of an earlier run');
    await generator.estimate(keeping);
    await generator.render(keeping, undefined);
    await generator.save(keeping, file);
    expect(client.commands.map((command) => command.name)).toEqual(['plan', 'concat', 'concat', 'concat']);
    for (const command of client.commands) expect(command.options.keepToProject).toBe(true);
  });
});

describe('an estimate', () => {
  it('is the estimate of the plan of that run, which keeps no file', async () => {
    const client = new FakeClient(concatResult(), planResult({ files: [entry('a.rs')] }));
    expect(await new ContextGenerator(client).estimate(selection)).toBe(1234);
    expect(client.commands).toEqual([{ name: 'plan', options: optionsOf(selection) }]);
  });

  it('is not asked for with a budget: its plan would read every file again', async () => {
    const client = new FakeClient();
    expect(await new ContextGenerator(client).estimate({ ...selection, tokenBudget: 1000 })).toBeUndefined();
    expect(client.commands).toEqual([]);
  });
});
