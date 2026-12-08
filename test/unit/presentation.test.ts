import { describe, expect, it } from 'vitest';
import {
  CfcBinaryError,
  CfcFailedError,
  CfcOutputLimitError,
  CfcProtocolError,
  CfcSchemaError,
  ERROR_KINDS,
} from '../../src/client/model/errors';
import { DEFAULT_FILTERS } from '../../src/client/model/options';
import { SKIP_REASONS, type ConcatResult } from '../../src/client/model/results';
import { parseOutput } from '../../src/client/json/json';
import * as Presentation from '../../src/presentation/presentation';
import { Texts } from '../../src/texts';
import { fixture } from './helpers';

function concat(name: string): ConcatResult {
  const output = parseOutput(
    {
      name: 'concat',
      options: { root: '/', filters: DEFAULT_FILTERS, treeOfSelection: false },
      destination: { kind: 'in_result' },
      countTokens: true,
    },
    fixture(name),
  );
  if (!output.ok) throw new Error(name);
  return output.result;
}

describe('sizes and numbers', () => {
  it('are said in powers of 1024, as the setting is typed', () => {
    expect(Presentation.size(0)).toBe('0 B');
    expect(Presentation.size(1023)).toBe('1023 B');
    expect(Presentation.size(1536)).toBe('1.5 KiB');
    expect(Presentation.size(8 * 1024 * 1024)).toBe('8 MiB');
    expect(Presentation.size(1024 * 1024 - 1)).toBe('1 MiB');
    expect(Presentation.size(12_981_346)).toBe('12.38 MiB');
    expect(Presentation.size(5 * 1024 ** 4)).toBe('5,120 GiB');
  });

  it('say a budget as it is typed where that is shorter', () => {
    expect(Presentation.tokens(100_000)).toBe('100k');
    expect(Presentation.tokens(2_000_000)).toBe('2M');
    expect(Presentation.tokens(99_500)).toBe('99,500');
    expect(Presentation.count(1234567)).toBe('1,234,567');
  });
});

describe('paths and names', () => {
  it('are shown from ~ on Unix, and as they are on Windows', () => {
    expect(Presentation.shownPath('/home/me/dev/project', '/home/me', '/')).toBe('~/dev/project');
    expect(Presentation.shownPath('/home/me', '/home/me', '/')).toBe('~');
    expect(Presentation.shownPath('/home/merlin/x', '/home/me', '/')).toBe('/home/merlin/x');
    expect(Presentation.shownPath('C:\\Users\\me\\project', 'C:\\Users\\me', '\\')).toBe(
      'C:\\Users\\me\\project',
    );
  });

  it('have a last name, whichever separator they are written with', () => {
    expect(Presentation.fileName('project/src/main.rs')).toBe('main.rs');
    expect(Presentation.fileName('project\\src\\main.rs')).toBe('main.rs');
    expect(Presentation.fileName('main.rs')).toBe('main.rs');
  });

  it('are shortened in the middle, so that the beginning and whole last names can be read', () => {
    expect(Presentation.brief('~/dev/project', 20)).toBe('~/dev/project');
    expect(Presentation.brief('~/dev/a/very/long/way/down/to/project/target', 20)).toBe('~/…/project/target');
    expect(Presentation.brief('C:\\Users\\me\\dev\\a\\long\\way\\project\\target', 22)).toBe(
      'C:\\…\\project\\target',
    );
    expect(Presentation.brief('a-very-long-file-name-without-any-separator.txt', 21)).toBe(
      'a-very-lon…arator.txt',
    );
    expect(
      Presentation.brief('a-very-long-file-name-without-any-separator.txt', 21).length,
    ).toBeLessThanOrEqual(21);
  });

  it('are listed two at a time, and the rest counted', () => {
    expect(Presentation.listed(['a', 'b'])).toBe('a, b');
    expect(Presentation.listed(['a', 'b', 'c', 'd'])).toBe('a, b, +2 more');
    expect(Presentation.listed(['a'], 40)).toBe('a, +39 more');
  });
});

describe('the summary of a run', () => {
  it('says files, size and tokens', () => {
    const result = concat('concat-document.json');
    expect(Presentation.summary(result)).toBe(
      '5 files · 4.28 KiB · 615 tokens (cl100k_base). Skipped 1: logo.png (binary).',
    );
  });

  it('names what was skipped, and why', () => {
    expect(Presentation.summary(concat('concat-skipped.json'))).toMatch(
      /^1 file · \d+ B\. Skipped 3: big\.txt \(too large\), logo\.png \(binary\), \+1 more\.$/,
    );
  });

  it('says how many files a budget left out, as a number and not as names', () => {
    const summary = Presentation.summary(concat('budget-concat.json'));
    expect(summary).toMatch(/2 files left out to fit 150 tokens\./);
    expect(summary).not.toContain('over budget');
    expect(summary).toMatch(/Skipped 1: logo\.png \(binary\)\./);
  });

  it('says which of the changed files were deleted, apart from what was skipped', () => {
    const summary = Presentation.summary(concat('changed-concat.json'));
    expect(summary).toMatch(/^4 files · /);
    expect(summary).toMatch(/Deleted 1: guide\.md\.$/);
  });

  it('names what a run that keeps to its project left aside, and why', () => {
    expect(Presentation.summary(concat('keep-concat.json'))).toBe(
      '6 files · 4.75 KiB. Skipped 5: context.txt (link out of the project), logo.png (binary), +3 more.',
    );
    expect(Presentation.summary(concat('keep-concat-vcs.json'))).toMatch(
      /^2 files · \d+ B\. Skipped 1: HEAD \(repository data\)\.$/,
    );
  });

  it('passes on what cfc warned of', () => {
    expect(Presentation.summary(concat('concat-warning.json'))).toContain(
      'Left out, as it is the output file: /work/project/context.txt.',
    );
  });

  it('says what a document of the changed files is of', () => {
    expect(Presentation.changesOf('/work/project', { diff: false })).toBe(
      'Changes in project since the last commit',
    );
    expect(Presentation.changesOf('C:\\work\\project', { since: 'origin/main', diff: true })).toBe(
      'Changes in project since origin/main',
    );
  });
});

describe('every value of cfc has a wording', () => {
  it('has a text for every skip reason, and says an unknown one as cfc said it', () => {
    for (const reason of SKIP_REASONS)
      expect(Presentation.skipReason({ reason, wireReason: reason })).toBe(Texts.skip[reason]);
    expect(Presentation.skipReason({ reason: 'other', wireReason: 'quarantined' })).toBe('quarantined');
  });

  it('has a title for every kind of failure, and the message of cfc after it', () => {
    for (const kind of [...ERROR_KINDS, 'unknown'] as const) {
      const text = Presentation.failure(
        new CfcFailedError({ kind, wireKind: kind, message: 'What cfc said.' }, 1),
      );
      expect(text, kind).toMatch(/^[^:]{8,}: .*What cfc said\./);
    }
  });

  it('says of a file cfc refuses whether it was to be read or to be written', () => {
    const failed = (name: string, file: string) => {
      const output = parseOutput(
        {
          name: 'concat',
          options: { root: '/work/project', filters: DEFAULT_FILTERS, treeOfSelection: false },
          destination: { kind: 'to_file', file },
          countTokens: true,
        },
        fixture(name),
      );
      if (output.ok) throw new Error(name);
      return Presentation.failure(new CfcFailedError(output.error, 2));
    };
    // The same kind of failure (outside_project): the document through a link, and a link of the selection.
    expect(failed('error-keep-output.json', '/work/project/context.txt')).toBe(
      'The document was not written: The output file leads out of the project, and the run keeps to its project (--keep-to-project): /work/project/context.txt',
    );
    expect(failed('error-keep-link.json', '/work/context.txt')).toBe(
      'The selection cannot be embedded: Outside the project: /work/project/notes.txt',
    );
    expect(failed('error-keep-special-file.json', '/work/context.txt')).toMatch(
      /^The selection cannot be embedded: Not a file: /,
    );
    expect(failed('error-write.json', '/work/no-such-directory/context.txt')).toMatch(
      /^The document was not written: Cannot write /,
    );
  });

  it('says a limit and a budget in its own words', () => {
    const tooLarge = new CfcFailedError(
      { kind: 'output_too_large', wireKind: 'output_too_large', message: 'm', limit: 8 * 1024 * 1024 },
      3,
    );
    expect(Presentation.failure(tooLarge)).toBe(
      'The document is too large: The document would be larger than the limit of 8 MiB.',
    );
    const budget = new CfcFailedError(
      {
        kind: 'token_budget_too_small',
        wireKind: 'token_budget_too_small',
        message: 'm',
        tokenBudget: 1000,
        tokensNeeded: 4321,
      },
      3,
    );
    expect(Presentation.failure(budget)).toContain('takes 4,321 tokens before its first file');
    expect(Presentation.failure(budget)).toContain('the budget is 1k');
  });

  it('words the failures that are not cfc speaking', () => {
    expect(Presentation.failure(new CfcSchemaError(2, 1))).toContain(
      'writes JSON schema 2; the extension reads 1',
    );
    expect(Presentation.failure(new CfcProtocolError('The cfc output is not JSON'))).toBe(
      'cfc answered unexpectedly: The cfc output is not JSON',
    );
    expect(Presentation.failure(new CfcOutputLimitError(65536))).toContain('more than 64 KiB');
  });

  it('words every problem with the executable', () => {
    const problems = {
      custom_not_found: new CfcBinaryError({ kind: 'custom_not_found', path: '/opt/cfc' }),
      custom_not_executable: new CfcBinaryError({ kind: 'custom_not_executable', path: '/opt/cfc' }),
      unsupported_platform: new CfcBinaryError({
        kind: 'unsupported_platform',
        platform: 'linux',
        arch: 'arm64',
      }),
      bundle_missing: new CfcBinaryError({ kind: 'bundle_missing', expectedAt: '/ext/bin/cfc' }),
      install_failed: new CfcBinaryError({ kind: 'install_failed', path: '/ext/bin/cfc', detail: 'EACCES' }),
      not_runnable: new CfcBinaryError({ kind: 'not_runnable', path: '/usr/bin/env', detail: 'not JSON' }),
      incompatible_schema: new CfcBinaryError({
        kind: 'incompatible_schema',
        path: '/opt/cfc',
        found: 2,
        supported: 1,
      }),
      too_old: new CfcBinaryError({
        kind: 'too_old',
        path: '/opt/cfc',
        version: '0.6.0',
        minimum: '0.7.0',
        missing: ['tree_selection'],
      }),
    };
    for (const [kind, problem] of Object.entries(problems)) {
      expect(Presentation.failure(problem), kind).toMatch(/^cfc cannot be run: .{20,}/);
    }
    expect(Presentation.failure(problems.too_old)).toBe(
      'cfc cannot be run: /opt/cfc is cfc 0.6.0, which lacks tree_selection. The extension needs cfc 0.7.0 or newer: update it, or clear the path in the settings to use the bundled one.',
    );
  });

  it('shows the progress of a run', () => {
    expect(Presentation.progress({ event: 'scan', entries: 1280 })).toEqual({
      message: 'Scanning… 1,280 entries',
    });
    expect(Presentation.progress({ event: 'fit', offered: 5, total: 10, taken: 3 })?.message).toBe(
      'Fitting files into the token budget… 5 of 10',
    );
    expect(
      Presentation.progress({
        event: 'file',
        index: 1,
        total: 4,
        displayPath: 'project\\src\\main.rs',
        bytes: 10,
      }),
    ).toEqual({
      message: 'File 1 of 4: main.rs',
      fraction: 0.25,
    });
    expect(
      Presentation.progress({ event: 'warning', warning: { kind: 'other', wireKind: 'x', message: 'm' } }),
    ).toBeUndefined();
  });
});
