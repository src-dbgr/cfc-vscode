import { describe, expect, it } from 'vitest';
import { parseOutput, parseProgressLine } from '../../../src/client/json/json';
import { CfcProtocolError, CfcSchemaError } from '../../../src/client/model/errors';
import {
  DEFAULT_FILTERS,
  firstFiles,
  type CfcCommand,
  type ConcatCommand,
  type PlanCommand,
} from '../../../src/client/model/options';
import { fixture } from '../helpers';

const options = { root: '/work/project', filters: DEFAULT_FILTERS, treeOfSelection: false };
const concat: ConcatCommand = {
  name: 'concat',
  options,
  destination: { kind: 'in_result' },
  countTokens: true,
};
const plan: PlanCommand = { name: 'plan', options };

function result<C extends CfcCommand>(command: C, name: string) {
  const output = parseOutput(command, fixture(name));
  if (!output.ok) throw new Error(`${name} is a failure`);
  return output.result;
}

function failure(name: string) {
  const output = parseOutput(concat, fixture(name));
  if (output.ok) throw new Error(`${name} is no failure`);
  return output.error;
}

describe('the JSON of cfc', () => {
  it('reads what a cfc says of itself', () => {
    const version = result({ name: 'version' }, 'changes-version.json');
    expect(version.version).toBe('0.8.0');
    expect(version.schemaVersion).toBe(1);
    expect(version.features).toContain('token_budget');
    expect(version.formats).toEqual(['plain', 'markdown', 'xml']);
  });

  it('reads a document with its size, its tokens and its files', () => {
    const document = result(concat, 'concat-document.json');
    expect(document.format).toBe('markdown');
    expect(document.document).toContain('fn main() {}');
    expect(document.tokens).toEqual({ encoding: 'cl100k_base', count: expect.any(Number) as number });
    expect(document.embeddedCount).toBe(document.files.filter((file) => file.skipped === undefined).length);
    expect(document.output).toBeUndefined();
    expect(document.overBudgetCount).toBe(0);
  });

  it('reads a run into a file, without a document', () => {
    const run = result(concat, 'concat-file.json');
    expect(run.output).toBe('/work/context.txt');
    expect(run.document).toBeUndefined();
  });

  it('reads why files were skipped, with the size and the message', () => {
    const skipped = new Map(
      result(concat, 'concat-skipped.json').files.map((file) => [file.relativePath, file.skipped]),
    );
    expect(skipped.get('logo.png')).toMatchObject({ reason: 'binary' });
    expect(skipped.get('big.txt')).toMatchObject({ reason: 'too_large', size: 4096 });
    expect(skipped.get('missing.txt')?.reason).toBe('unreadable');
    expect(skipped.get('missing.txt')?.message).toEqual(expect.any(String));
    expect(skipped.get('src/main.rs')).toBeUndefined();
  });

  it('reads a warning', () => {
    expect(result(concat, 'concat-warning.json').warnings).toEqual([
      {
        kind: 'output_in_project',
        wireKind: 'output_in_project',
        message: expect.any(String) as string,
        path: '/work/project/context.txt',
      },
    ]);
    expect(result(concat, 'next-concat-ignored-from-above.json').warnings[0]).toMatchObject({
      kind: 'ignored_from_above',
      path: '/work/above/.gitignore',
    });
  });

  it('reads a directory that stands for no file', () => {
    const ignored = result(concat, 'next-concat-ignored.json');
    expect(ignored.embeddedCount).toBe(0);
    expect(ignored.files).toEqual([
      expect.objectContaining({
        relativePath: 'target',
        inDocument: false,
        skipped: { reason: 'ignored', wireReason: 'ignored' },
      }),
    ]);
  });

  it('reads a plan', () => {
    const planned = result(plan, 'plan.json');
    expect(planned.selectedCount).toBeGreaterThan(0);
    expect(planned.estimatedBytes).toBeGreaterThan(planned.totalBytes);
    expect(planned.warnings).toEqual([]);
    expect(planned.tokens).toBeUndefined();
  });

  it('reads the changed files, and counts the deleted ones over all files', () => {
    const changed = result(concat, 'changed-concat.json');
    const kinds = new Map(changed.files.map((file) => [file.relativePath, file.change]));
    expect(kinds.get('docs/guide.md')).toEqual({ kind: 'deleted' });
    expect(kinds.get('src/sub/b.txt')).toEqual({ kind: 'renamed', from: 'src/sub/a.txt' });
    expect(changed.deletedCount).toBe(1);
    expect(changed.embeddedCount).toBe(4);
  });

  it('reads a run and a plan with a budget, and counts what did not fit whatever is kept', () => {
    const output = parseOutput(concat, fixture('budget-concat.json'), () => false);
    if (!output.ok) throw new Error('a failure');
    expect(output.result.files).toEqual([]);
    expect(output.result.tokenBudget).toBe(150);
    expect(output.result.tokens?.count).toBeLessThanOrEqual(150);
    expect(output.result.overBudgetCount).toBeGreaterThan(0);

    const planned = result(plan, 'budget-plan.json');
    expect(planned.tokenBudget).toBe(150);
    expect(planned.tokens?.encoding).toBe('cl100k_base');
    expect(planned.overBudgetCount).toBe(output.result.overBudgetCount);
  });

  it('reads what a run that keeps to its project left aside, as a run and as a plan', () => {
    expect(result({ name: 'version' }, 'keep-version.json').features).toContain('keep_to_project');
    for (const run of [result(concat, 'keep-concat.json'), result(plan, 'keep-plan.json')]) {
      const files = new Map(run.files.map((file) => [file.relativePath, file]));
      // A link out of the project, to a file or to a directory, and what is no file.
      for (const link of ['notes.txt', 'shared', 'context.txt'])
        expect(files.get(link), link).toMatchObject({
          inDocument: false,
          skipped: { reason: 'link_out_of_project' },
        });
      expect(files.get('pipe')).toMatchObject({ inDocument: false, skipped: { reason: 'special_file' } });
      // A link that stays inside is a file of the project.
      expect(files.get('inside.rs')).toMatchObject({ inDocument: true, skipped: undefined });
    }
    expect(result(concat, 'keep-concat.json')).toMatchObject({ embeddedCount: 6, skippedCount: 5 });
    expect(result(plan, 'keep-plan.json')).toMatchObject({ selectedCount: 6, leftOutCount: 5 });
  });

  it('reads the data of a repository that was named and left aside: it has no size', () => {
    const run = result(concat, 'keep-concat-vcs.json');
    expect(run.embeddedCount).toBe(2);
    expect(run.files.find((file) => file.relativePath === '.git/HEAD')).toMatchObject({
      inDocument: false,
      size: undefined,
      skipped: { reason: 'vcs_metadata' },
    });
  });

  it('reads what such a run refuses: a link out of the project or a pipe that is named, and to write through a link', () => {
    expect(failure('error-keep-link.json')).toMatchObject({
      kind: 'outside_project',
      path: '/work/project/notes.txt',
    });
    expect(failure('error-keep-special-file.json')).toMatchObject({
      kind: 'not_a_file',
      path: '/work/project/pipe',
    });
    expect(failure('error-keep-output.json')).toMatchObject({
      kind: 'outside_project',
      path: '/work/project/context.txt',
    });
  });

  it('tells a failure that is about the output file from one that is about the selection', () => {
    const into = (file: string): ConcatCommand => ({ ...concat, destination: { kind: 'to_file', file } });
    const about = (command: CfcCommand, name: string) => {
      const output = parseOutput(command, fixture(name));
      if (output.ok) throw new Error(`${name} is no failure`);
      return output.error.pathIsOutput;
    };
    // The path of the failure is the file the run was to write, however that file was written down.
    expect(about(into('/work/project/context.txt'), 'error-keep-output.json')).toBe(true);
    expect(about(into('/work/project/src/../context.txt'), 'error-keep-output.json')).toBe(true);
    expect(about(into('/work/no-such-directory/context.txt'), 'error-write.json')).toBe(true);
    // The same kind for a file of the selection, in a run that writes elsewhere or writes no file at all.
    expect(about(into('/work/context.txt'), 'error-keep-link.json')).toBeUndefined();
    expect(about(into('/work/context.txt'), 'error-keep-special-file.json')).toBeUndefined();
    expect(about(concat, 'error-keep-output.json')).toBeUndefined();
    expect(about(plan, 'error-keep-link.json')).toBeUndefined();
    // A failure without a path is about neither.
    expect(about(into('/work/context.txt'), 'error-usage.json')).toBeUndefined();
  });

  it('keeps the files the caller wants, and the counts of all', () => {
    const output = parseOutput(plan, fixture('plan.json'), firstFiles(2));
    if (!output.ok) throw new Error('a failure');
    expect(output.result.files).toHaveLength(2);
    expect(output.result.selectedCount).toBeGreaterThan(2);
  });

  it.each([
    ['error-usage.json', 'usage'],
    ['error-invalid-pattern.json', 'invalid_pattern'],
    ['error-outside-project.json', 'outside_project'],
    ['error-output-too-large.json', 'output_too_large'],
    ['error-token-budget-too-small.json', 'token_budget_too_small'],
    ['error-invalid-revision.json', 'invalid_revision'],
    ['error-git.json', 'git'],
    ['error-io.json', 'io'],
    ['error-write.json', 'write'],
    ['error-cancelled.json', 'cancelled'],
  ])('reads the failure of %s as %s', (name, kind) => {
    expect(failure(name)).toMatchObject({ kind, wireKind: kind, message: expect.any(String) as string });
  });

  it('reads what a failure is about', () => {
    expect(failure('error-invalid-pattern.json').pattern).toBe('[');
    expect(failure('error-output-too-large.json').limit).toBe(10);
    expect(failure('error-token-budget-too-small.json')).toMatchObject({ tokenBudget: 5, tokensNeeded: 40 });
  });
});

describe('what a later cfc may add', () => {
  const document = JSON.parse(fixture('concat-skipped.json')) as Record<string, unknown> & {
    files: Record<string, unknown>[];
  };

  it('passes over fields it does not know, at every level', () => {
    const later = {
      ...document,
      generator: { name: 'cfc', build: [1, 2, 3] },
      files: document.files.map((file) => ({ ...file, language: 'rust', lines: 12 })),
    };
    const output = parseOutput(concat, JSON.stringify(later));
    expect(output.ok && output.result.files).toHaveLength(document.files.length);
  });

  it('reads a skip reason, a warning and a failure it does not know as "something else"', () => {
    const later = {
      ...document,
      files: [{ ...document.files[0], skipped: { reason: 'quarantined', by: 'policy' } }],
      warnings: [{ kind: 'slow_disk', message: 'The disk is slow.', path: null }],
    };
    const output = parseOutput(concat, JSON.stringify(later));
    if (!output.ok) throw new Error('a failure');
    expect(output.result.files[0]?.skipped).toEqual({ reason: 'other', wireReason: 'quarantined' });
    expect(output.result.warnings[0]).toMatchObject({ kind: 'other', wireKind: 'slow_disk' });

    const failed = parseOutput(
      concat,
      '{"schema_version":1,"error":{"kind":"quota","message":"No quota left","path":null}}',
    );
    expect(!failed.ok && failed.error).toMatchObject({
      kind: 'unknown',
      wireKind: 'quota',
      message: 'No quota left',
    });
  });

  it('refuses another schema version, and says so rather than what it tripped over', () => {
    expect(() => parseOutput(concat, '{"schema_version":2,"files":"elsewhere"}')).toThrow(CfcSchemaError);
  });

  it('names the field that is missing or of another type', () => {
    expect(() => parseOutput(plan, '{"schema_version":1,"command":"plan"}')).toThrow(
      /lacks the field 'counts'/,
    );
    expect(() => parseOutput({ name: 'version' }, '{"schema_version":1,"version":8}')).toThrow(
      /'version' of the cfc output is not a string/,
    );
    expect(() => parseOutput(plan, 'cfc 0.8.0')).toThrow(CfcProtocolError);
    expect(() => parseOutput(plan, '[]')).toThrow(/not an object/);
  });
});

describe('the progress of cfc', () => {
  const events = (name: string) =>
    fixture(name)
      .split('\n')
      .map(parseProgressLine)
      .filter((event) => event !== undefined);

  it('reads the files of a run', () => {
    const files = events('progress-concat.ndjson').filter((event) => event.event === 'file');
    expect(files.at(-1)).toMatchObject({ index: files.length, total: files.length });
    expect(files[0]).toMatchObject({
      displayPath: expect.stringContaining('project') as string,
      bytes: expect.any(Number) as number,
    });
  });

  it('reads the fitting into a budget, a warning, a cancellation and a failure', () => {
    expect(events('progress-budget.ndjson')[0]).toEqual({ event: 'fit', offered: 5, total: 5, taken: 3 });
    expect(
      events('progress-warning.ndjson').some(
        (event) => event.event === 'warning' && event.warning.kind === 'output_in_project',
      ),
    ).toBe(true);
    expect(events('progress-cancelled.ndjson').map((event) => event.event)).toContain('cancelling');
    expect(events('progress-error.ndjson').at(-1)).toMatchObject({
      event: 'error',
      error: { kind: 'output_too_large', limit: 10 },
    });
  });

  it('passes over an event it does not know, and a line that is no event', () => {
    expect(parseProgressLine('{"event":"index","built":3}')).toBeUndefined();
    expect(parseProgressLine('cfc: something for a person')).toBeUndefined();
    expect(parseProgressLine('{"event":"file"}')).toBeUndefined();
    expect(parseProgressLine('')).toBeUndefined();
    expect(parseProgressLine('{"event":"scan","entries":7,"path":null,"depth":2}')).toEqual({
      event: 'scan',
      entries: 7,
      path: undefined,
    });
  });
});
