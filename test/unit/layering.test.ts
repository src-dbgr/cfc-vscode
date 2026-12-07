import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPOSITORY_ROOT } from './helpers';

/**
 * The order of the modules below src/. A file imports from its own module and from modules of a
 * lower rank only; modules of one rank do not know each other. So there is no cycle, the client
 * and the use cases are free of the editor, and docs/architecture.md has a table that is true.
 */
const RANKS: Record<string, number> = {
  '.': 0, // ids.ts, texts.ts (extension.ts, the composition root, is the one file above everything)
  'client/model': 1,
  'client/args': 2,
  'client/json': 2,
  'client/process': 3,
  'client/exec': 4,
  'client/binary': 5,
  client: 6,
  context: 7,
  settings: 8,
  presentation: 9,
  notification: 10,
  services: 11,
  ui: 12,
  commands: 13,
};

/** The modules that know VS Code: what shows something to the user, and the composition root. */
const KNOWS_VSCODE = new Set(['ui', 'commands']);
const COMPOSITION_ROOT = 'extension.ts';

const SOURCES = path.join(REPOSITORY_ROOT, 'src');

function sourceFiles(directory = SOURCES): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(file) : file.endsWith('.ts') ? [file] : [];
  });
}

function moduleOf(file: string): string {
  return path.relative(SOURCES, path.dirname(file)).split(path.sep).join('/') || '.';
}

function importsOf(file: string): string[] {
  const text = fs.readFileSync(file, 'utf8');
  return [...text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((match) => match[1]!);
}

describe('the layers', () => {
  const files = sourceFiles();

  it('know every module there is', () => {
    expect([...new Set(files.map(moduleOf))].sort()).toEqual(Object.keys(RANKS).sort());
  });

  it('point downwards only', () => {
    const violations: string[] = [];
    for (const file of files) {
      const from = moduleOf(file);
      if (path.relative(SOURCES, file) === COMPOSITION_ROOT) continue;
      for (const imported of importsOf(file).filter((name) => name.startsWith('.'))) {
        const to = moduleOf(path.resolve(path.dirname(file), imported) + '.ts');
        if (to !== from && RANKS[to]! >= RANKS[from]!) {
          violations.push(`${path.relative(SOURCES, file)} (${from}) imports ${imported} (${to})`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('keep VS Code out of the client and the use cases', () => {
    const offenders = files.filter(
      (file) =>
        importsOf(file).includes('vscode') &&
        !KNOWS_VSCODE.has(moduleOf(file)) &&
        path.relative(SOURCES, file) !== COMPOSITION_ROOT,
    );
    expect(offenders.map((file) => path.relative(SOURCES, file))).toEqual([]);
  });

  it('start a process in one place, and nowhere through a shell', () => {
    const starters = files.filter((file) =>
      importsOf(file).some((name) => name === 'node:child_process' || name === 'child_process'),
    );
    expect(starters.map((file) => path.relative(SOURCES, file).split(path.sep).join('/'))).toEqual([
      'client/process/nodeRunner.ts',
    ]);
    const runner = fs.readFileSync(starters[0]!, 'utf8');
    expect(runner).toContain('shell: false');
    expect(runner).not.toMatch(/\bexec(Sync)?\(/);
  });

  it('name the options and the fields of cfc in one place each', () => {
    const naming = (pattern: RegExp) =>
      files
        .filter((file) => pattern.test(fs.readFileSync(file, 'utf8')))
        .map((file) => path.relative(SOURCES, file).split(path.sep).join('/'));
    expect(naming(/'--(json|files-from|changed|token-budget|include-document)'/)).toEqual([
      'client/args/arguments.ts',
    ]);
    expect(naming(/'(relative_path|display_path|schema_version|in_document)'/)).toEqual([
      'client/json/json.ts',
    ]);
  });
});
