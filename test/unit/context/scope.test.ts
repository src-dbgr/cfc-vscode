import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ContextScopes,
  gitRepository,
  isWithin,
  relativeTo,
  type SelectedItem,
} from '../../../src/context/scope';
import { temporaryDirectory, write } from '../helpers';

const file = (...names: string[]): SelectedItem => ({ path: path.join(...names), isDirectory: false });
const folder = (...names: string[]): SelectedItem => ({ path: path.join(...names), isDirectory: true });

/** A home directory that holds nothing of the test. */
function scopes(home?: string): ContextScopes {
  return new ContextScopes(gitRepository, home ?? path.join(temporaryDirectory(), 'home'));
}

function workspace(files: Record<string, string>): string {
  const directory = path.join(temporaryDirectory(), 'project');
  write(directory, files);
  return directory;
}

describe('the root of a selection', () => {
  it('is the workspace folder, and the selection is named from it with /', async () => {
    const project = workspace({
      'src/main.rs': '',
      'src/sub/a.txt': '',
      'docs/guide.md': '',
      'README.md': '',
    });
    const resolution = await scopes().ofSelection(
      [file(project, 'README.md'), folder(project, 'src', 'sub'), file(project, 'docs', 'guide.md')],
      [project],
    );
    expect(resolution).toEqual({
      kind: 'resolved',
      scope: {
        kind: 'selection',
        root: project,
        files: ['README.md', 'docs/guide.md'],
        directories: ['src/sub'],
      },
    });
  });

  it('is the workspace folder also when it lies below the root of its repository: cfc reads the ignore files above it', async () => {
    const repository = workspace({
      '.git/HEAD': 'ref: refs/heads/main\n',
      '.gitignore': '.env\n',
      'backend/src/main.rs': '',
    });
    const backend = path.join(repository, 'backend');
    const resolution = await scopes().ofSelection([file(backend, 'src', 'main.rs')], [backend]);
    expect(resolution).toMatchObject({ scope: { root: backend, files: ['src/main.rs'] } });
  });

  it('is a repository that lies in the workspace folder: a nested clone is a project of its own', async () => {
    const project = workspace({ 'vendor/lib/.git/HEAD': '', 'vendor/lib/src/lib.rs': '', 'src/main.rs': '' });
    const resolution = await scopes().ofSelection(
      [file(project, 'vendor', 'lib', 'src', 'lib.rs')],
      [project],
    );
    expect(resolution).toMatchObject({
      scope: { root: path.join(project, 'vendor', 'lib'), files: ['src/lib.rs'] },
    });
  });

  it('is the whole root when the root itself is selected, whatever else is', async () => {
    const project = workspace({ 'src/main.rs': '' });
    const resolution = await scopes().ofSelection(
      [folder(project), file(project, 'src', 'main.rs')],
      [project],
    );
    expect(resolution).toEqual({ kind: 'resolved', scope: { kind: 'directory', root: project } });
  });

  it('drops what lies below a selected folder, and what is selected twice', async () => {
    const project = workspace({ 'src/main.rs': '', 'src/sub/a.txt': '' });
    const resolution = await scopes().ofSelection(
      [
        folder(project, 'src'),
        file(project, 'src', 'main.rs'),
        folder(project, 'src', 'sub'),
        folder(project, 'src'),
      ],
      [project],
    );
    expect(resolution).toMatchObject({ scope: { files: [], directories: ['src'] } });
  });

  it('is the outermost workspace folder where one lies in another', async () => {
    const project = workspace({ 'packages/app/src/index.ts': '' });
    const inner = path.join(project, 'packages', 'app');
    const resolution = await scopes().ofSelection([file(inner, 'src', 'index.ts')], [inner, project]);
    expect(resolution).toMatchObject({ scope: { root: project, files: ['packages/app/src/index.ts'] } });
  });

  it('outside of the workspace is the repository, else the folder itself or the folder of the file', async () => {
    const project = workspace({ 'src/main.rs': '' });
    const elsewhere = path.join(temporaryDirectory(), 'elsewhere');
    write(elsewhere, {
      'clone/.git/HEAD': '',
      'clone/lib/a.rs': '',
      'loose/notes.txt': '',
      'loose/more/b.txt': '',
    });

    expect(await scopes().ofSelection([file(elsewhere, 'clone', 'lib', 'a.rs')], [project])).toMatchObject({
      scope: { root: path.join(elsewhere, 'clone'), files: ['lib/a.rs'] },
    });
    expect(await scopes().ofSelection([file(elsewhere, 'loose', 'notes.txt')], [project])).toMatchObject({
      scope: { root: path.join(elsewhere, 'loose'), files: ['notes.txt'] },
    });
    expect(await scopes().ofSelection([folder(elsewhere, 'loose', 'more')], [project])).toEqual({
      kind: 'resolved',
      scope: { kind: 'directory', root: path.join(elsewhere, 'loose', 'more') },
    });
  });

  it('is never the home directory by way of a repository that is, or holds, it', async () => {
    const home = path.join(temporaryDirectory(), 'home');
    write(home, {
      '.git/HEAD': '',
      '.gitignore': '*\n',
      'notes/todo.txt': '',
      'dev/project/src/main.rs': '',
    });
    const project = path.join(home, 'dev', 'project');

    // In the workspace: the workspace folder. Outside of it: the folder of the file, not the home directory.
    expect(await scopes(home).ofSelection([file(project, 'src', 'main.rs')], [project])).toMatchObject({
      scope: { root: project },
    });
    expect(await scopes(home).ofSelection([file(home, 'notes', 'todo.txt')], [project])).toMatchObject({
      scope: { root: path.join(home, 'notes'), files: ['todo.txt'] },
    });
  });

  it.runIf(process.platform !== 'win32')('knows the home directory behind a link', async () => {
    const real = path.join(temporaryDirectory(), 'volume', 'me');
    write(real, { '.git/HEAD': '', 'notes/todo.txt': '' });
    const link = path.join(temporaryDirectory(), 'home-link');
    fs.symlinkSync(real, link);
    const resolution = await scopes(link).ofSelection([file(real, 'notes', 'todo.txt')], []);
    expect(resolution).toMatchObject({ scope: { root: path.join(real, 'notes') } });
  });

  it('refuses a selection across two workspace folders, and names them', async () => {
    const frontend = workspace({ 'src/app.ts': '' });
    const backend = workspace({ 'src/main.rs': '' });
    const resolution = await scopes().ofSelection(
      [file(frontend, 'src', 'app.ts'), file(backend, 'src', 'main.rs')],
      [frontend, backend],
    );
    expect(resolution).toEqual({ kind: 'several_roots', roots: [frontend, backend].sort() });
  });

  it('refuses a selection across a workspace folder and a repository inside it', async () => {
    const project = workspace({ 'src/main.rs': '', 'vendor/lib/.git/HEAD': '', 'vendor/lib/lib.rs': '' });
    const resolution = await scopes().ofSelection(
      [file(project, 'src', 'main.rs'), file(project, 'vendor', 'lib', 'lib.rs')],
      [project],
    );
    expect(resolution).toMatchObject({
      kind: 'several_roots',
      roots: [project, path.join(project, 'vendor', 'lib')],
    });
  });

  it('is empty for nothing', async () => {
    expect(await scopes().ofSelection([], ['/anywhere'])).toEqual({ kind: 'empty' });
  });
});

describe('the scope of "what has changed here"', () => {
  it('is the whole root of what is selected, not the selection', async () => {
    const project = workspace({ 'src/main.rs': '' });
    expect(await scopes().ofRootOf([file(project, 'src', 'main.rs')], [project])).toEqual({
      kind: 'resolved',
      scope: { kind: 'directory', root: project },
    });
  });

  it('is refused across two roots like a selection, and empty for nothing', async () => {
    const a = workspace({ 'a.txt': '' });
    const b = workspace({ 'b.txt': '' });
    expect((await scopes().ofRootOf([file(a, 'a.txt'), file(b, 'b.txt')], [a, b])).kind).toBe(
      'several_roots',
    );
    expect((await scopes().ofRootOf([], [a])).kind).toBe('empty');
  });
});

describe('paths', () => {
  it('tells what lies in a directory from what only begins like it', () => {
    const base = path.join(path.sep, 'work', 'project');
    expect(isWithin(base, base)).toBe(true);
    expect(isWithin(base, path.join(base, 'src', 'a.rs'))).toBe(true);
    expect(isWithin(base, path.join(base, '..hidden'))).toBe(true);
    expect(isWithin(base, base + '-old')).toBe(false);
    expect(isWithin(base, path.dirname(base))).toBe(false);
  });

  it('names a file from its root with / on every system', () => {
    const base = path.join(path.sep, 'work', 'project');
    expect(relativeTo(base, path.join(base, 'src', 'sub', 'a b.txt'))).toBe('src/sub/a b.txt');
  });

  it('finds the repository by a .git directory or a .git file, upwards', async () => {
    const directory = temporaryDirectory();
    write(directory, {
      'clone/.git/HEAD': '',
      'clone/a/b/c.txt': '',
      'worktree/.git': 'gitdir: ../clone/.git/worktrees/w\n',
      'worktree/src/x': '',
    });
    expect(await gitRepository(path.join(directory, 'clone', 'a', 'b'))).toBe(path.join(directory, 'clone'));
    expect(await gitRepository(path.join(directory, 'worktree', 'src'))).toBe(
      path.join(directory, 'worktree'),
    );
  });
});
