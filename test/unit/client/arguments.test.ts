import { describe, expect, it } from 'vitest';
import { argumentsOf } from '../../../src/client/args/arguments';
import { DEFAULT_FILTERS, type CfcOptions } from '../../../src/client/model/options';

const options: CfcOptions = { root: '/work/project', filters: DEFAULT_FILTERS, treeOfSelection: false };

describe('the arguments of cfc', () => {
  it('asks for the version as JSON', () => {
    expect(argumentsOf({ name: 'version' })).toEqual({ args: ['version', '--json'] });
  });

  it('writes a plan of a directory with nothing but the format and the root, after --', () => {
    expect(argumentsOf({ name: 'plan', options })).toEqual({
      args: ['plan', '--json', '--format=plain', '--', '/work/project'],
      stdin: undefined,
    });
  });

  it('asks for the document in the result, with the tokens, a limit and the progress', () => {
    const invocation = argumentsOf(
      {
        name: 'concat',
        options,
        destination: { kind: 'in_result' },
        countTokens: true,
        maxOutputBytes: 8388608,
      },
      true,
    );
    expect(invocation.args).toEqual([
      'concat',
      '--json',
      '--progress',
      '--include-document',
      '--tokens',
      '--max-output=8388608',
      '--format=plain',
      '--',
      '/work/project',
    ]);
  });

  it('hands a selection over on standard input, NUL-terminated, never as arguments', () => {
    const invocation = argumentsOf({
      name: 'concat',
      options: {
        ...options,
        files: ['src', 'docs/a b.md', '--version', 'new\nline.txt'],
        treeOfSelection: true,
      },
      destination: { kind: 'to_file', file: '/home/me/out put.md' },
      countTokens: false,
    });
    expect(invocation.args).toEqual([
      'concat',
      '--json',
      '--output=/home/me/out put.md',
      '--format=plain',
      '--tree=selection',
      '--files-from=-',
      '--null',
      '--',
      '/work/project',
    ]);
    expect(invocation.stdin?.toString('utf8')).toBe('src\0docs/a b.md\0--version\0new\nline.txt\0');
  });

  it('writes an empty selection as an empty list, which selects nothing', () => {
    const invocation = argumentsOf({ name: 'plan', options: { ...options, files: [] } });
    expect(invocation.args).toContain('--files-from=-');
    expect(invocation.stdin?.length).toBe(0);
  });

  it('writes the filters: format, ignore patterns, ignore files, tree', () => {
    const invocation = argumentsOf({
      name: 'plan',
      options: {
        ...options,
        // With the tree switched off there is no scope of the tree to ask for.
        treeOfSelection: true,
        filters: {
          format: 'markdown',
          ignorePatterns: ['*.log', '-secret/'],
          respectIgnoreFiles: false,
          includeTree: false,
        },
      },
    });
    expect(invocation.args).toEqual([
      'plan',
      '--json',
      '--format=markdown',
      '--ignore=*.log',
      '--ignore=-secret/',
      '--no-ignore-files',
      '--no-tree',
      '--',
      '/work/project',
    ]);
  });

  it('writes the changed files, the revision as the value of its option, the diff and the budget', () => {
    const since = argumentsOf({
      name: 'plan',
      options: { ...options, changed: { since: '--upload-pack=evil', diff: true }, tokenBudget: 100000 },
    });
    expect(since.args).toEqual([
      'plan',
      '--json',
      '--format=plain',
      '--changed',
      '--since=--upload-pack=evil',
      '--diff',
      '--token-budget=100000',
      '--',
      '/work/project',
    ]);
    const lastCommit = argumentsOf({ name: 'plan', options: { ...options, changed: { diff: false } } });
    expect(lastCommit.args).toEqual(['plan', '--json', '--format=plain', '--changed', '--', '/work/project']);
  });

  it('asks for a run that writes nothing, to learn what the document would hold', () => {
    const invocation = argumentsOf({
      name: 'concat',
      options,
      destination: { kind: 'measure' },
      countTokens: true,
    });
    expect(invocation.args).toEqual([
      'concat',
      '--json',
      '--tokens',
      '--format=plain',
      '--',
      '/work/project',
    ]);
  });

  it('asks cfc to keep to the project only where the options say so', () => {
    expect(argumentsOf({ name: 'plan', options: { ...options, keepToProject: true } }).args).toEqual([
      'plan',
      '--json',
      '--format=plain',
      '--keep-to-project',
      '--',
      '/work/project',
    ]);
    // A run is asked as its plan is: the plan is then the plan of that run.
    const concat = (keepToProject: boolean | undefined) =>
      argumentsOf({
        name: 'concat',
        options: { ...options, keepToProject },
        destination: { kind: 'to_file', file: '/work/context.txt' },
        countTokens: false,
      }).args;
    expect(concat(true)).toContain('--keep-to-project');
    expect(concat(true).indexOf('--keep-to-project')).toBeLessThan(concat(true).indexOf('--'));
    for (const no of [false, undefined]) {
      expect(argumentsOf({ name: 'plan', options: { ...options, keepToProject: no } }).args).not.toContain(
        '--keep-to-project',
      );
      expect(concat(no)).not.toContain('--keep-to-project');
    }
  });

  it('keeps a root that begins with a dash behind --', () => {
    const invocation = argumentsOf({ name: 'plan', options: { ...options, root: '-rf' } });
    expect(invocation.args.slice(-2)).toEqual(['--', '-rf']);
  });
});
