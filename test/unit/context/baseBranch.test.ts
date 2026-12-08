import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BaseBranch, FALLBACK_BRANCH, isBranchName, MAX_LINE_BYTES } from '../../../src/context/baseBranch';
import { temporaryDirectory, write } from '../helpers';

const HASH = '0123456789abcdef0123456789abcdef01234567';
const unix = process.platform !== 'win32';

function repository(files: Record<string, string>): string {
  const directory = path.join(temporaryDirectory(), 'repository');
  write(directory, { '.git/HEAD': 'ref: refs/heads/feature\n', ...files });
  return directory;
}

const suggest = (directory: string) => new BaseBranch().suggest(directory);

describe('the branch that is suggested', () => {
  it('is the default branch of the remote, under its local name if there is such a branch', async () => {
    const directory = repository({
      '.git/refs/remotes/origin/HEAD': 'ref: refs/remotes/origin/develop\n',
      '.git/refs/heads/develop': `${HASH}\n`,
      '.git/refs/heads/main': `${HASH}\n`,
    });
    expect(await suggest(path.join(directory))).toBe('develop');
  });

  it('is origin/<name> where there is no local branch of that name', async () => {
    const directory = repository({ '.git/refs/remotes/origin/HEAD': 'ref: refs/remotes/origin/trunk\r\n' });
    expect(await suggest(directory)).toBe('origin/trunk');
  });

  it('finds a branch that is packed, and a branch with a slash in its name', async () => {
    const directory = repository({
      '.git/refs/remotes/origin/HEAD': 'ref: refs/remotes/origin/release/2.x\n',
      '.git/packed-refs': `# pack-refs with: peeled fully-peeled sorted\n${HASH} refs/heads/release/2.x\n${HASH} refs/tags/v1\n`,
    });
    expect(await suggest(directory)).toBe('release/2.x');
  });

  it('is a local main, then a local master, where the remote says nothing', async () => {
    expect(await suggest(repository({ '.git/refs/heads/master': HASH, '.git/refs/heads/main': HASH }))).toBe(
      'main',
    );
    expect(await suggest(repository({ '.git/packed-refs': `${HASH} refs/heads/master` }))).toBe('master');
    // A packed ref that only ends like the branch is another branch.
    expect(await suggest(repository({ '.git/packed-refs': `${HASH} refs/heads/not-master\n` }))).toBe(
      FALLBACK_BRANCH,
    );
  });

  it('is read from a directory below the root, and from the repository a work tree belongs to', async () => {
    const directory = repository({ '.git/refs/heads/master': HASH, 'src/deep/file.txt': '' });
    expect(await suggest(path.join(directory, 'src', 'deep'))).toBe('master');

    write(directory, {
      '.git/worktrees/w/commondir': '../..\n',
      '.git/worktrees/w/HEAD': 'ref: refs/heads/w\n',
    });
    const worktree = path.join(path.dirname(directory), 'worktree');
    write(worktree, { '.git': `gitdir: ${path.join(directory, '.git', 'worktrees', 'w')}\n` });
    expect(await suggest(worktree)).toBe('master');
  });

  it('is the usual name where there is no repository, or one that tells nothing', async () => {
    expect(await suggest(temporaryDirectory())).toBe(FALLBACK_BRANCH);
    expect(await suggest(repository({}))).toBe(FALLBACK_BRANCH);
  });

  it.runIf(gitIsInstalled())('is what git itself calls the default branch of a clone', async () => {
    const directory = temporaryDirectory();
    const git = (cwd: string, ...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args],
        { cwd, stdio: 'pipe' },
      );
    const upstream = path.join(directory, 'upstream');
    fs.mkdirSync(upstream);
    git(upstream, 'init', '-q', '-b', 'trunk');
    git(upstream, 'commit', '-q', '--allow-empty', '-m', 'first');
    git(directory, 'clone', '-q', upstream, 'clone');
    const clone = path.join(directory, 'clone');
    expect(await suggest(clone)).toBe('trunk');
    git(clone, 'checkout', '-q', '-b', 'feature');
    git(clone, 'branch', '-q', '-D', 'trunk');
    git(clone, 'pack-refs', '--all');
    expect(await suggest(clone)).toBe('origin/trunk');
  });
});

describe('a repository that was made to be opened', () => {
  it('suggests nothing git would not take for the name of a branch', async () => {
    for (const name of [
      '--upload-pack=evil',
      'a b',
      'a..b',
      'x\u202egnp.exe',
      '.hidden',
      'a.lock',
      'a/',
      'ma\u200bin',
    ]) {
      const directory = repository({
        '.git/refs/remotes/origin/HEAD': `ref: refs/remotes/origin/${name}\n`,
        '.git/refs/heads/master': HASH,
      });
      expect(await suggest(directory), JSON.stringify(name)).toBe('master');
    }
  });

  it('does not take a ref whose first line does not end where a ref ends', async () => {
    const long = 'ref: refs/remotes/origin/' + 'a'.repeat(MAX_LINE_BYTES * 2);
    expect(
      await suggest(repository({ '.git/refs/remotes/origin/HEAD': long, '.git/refs/heads/master': HASH })),
    ).toBe('master');
  });

  it.runIf(unix)('follows no link: not for a ref, not for a branch, not for packed-refs', async () => {
    const outside = temporaryDirectory();
    write(outside, {
      HEAD: 'ref: refs/remotes/origin/stolen\n',
      branch: HASH,
      packed: `${HASH} refs/heads/master\n`,
    });
    const directory = repository({ '.git/refs/heads/.keep': '', '.git/refs/remotes/origin/.keep': '' });
    fs.symlinkSync(
      path.join(outside, 'HEAD'),
      path.join(directory, '.git', 'refs', 'remotes', 'origin', 'HEAD'),
    );
    fs.symlinkSync(path.join(outside, 'branch'), path.join(directory, '.git', 'refs', 'heads', 'main'));
    fs.symlinkSync(path.join(outside, 'packed'), path.join(directory, '.git', 'packed-refs'));
    expect(await suggest(directory)).toBe(FALLBACK_BRANCH);
  });

  it.runIf(unix)('does not wait for a ref that is a FIFO', async () => {
    const directory = repository({ '.git/refs/remotes/origin/.keep': '', '.git/refs/heads/master': HASH });
    execFileSync('mkfifo', [path.join(directory, '.git', 'refs', 'remotes', 'origin', 'HEAD')]);
    expect(await new BaseBranch().suggestInTime(directory, 2_000)).toBe('master');
  });

  it('gives the usual name when the disk does not answer in time', async () => {
    const never = new BaseBranch(() => new Promise<string | undefined>(() => undefined));
    expect(await never.suggestInTime('/anywhere', 50)).toBe(FALLBACK_BRANCH);
  });
});

describe('the name of a branch', () => {
  it('is what git check-ref-format takes for one', () => {
    for (const name of ['main', 'origin/main', 'release/2.x', 'feature/JIRA-123_fix', 'ümlaut', 'v1.0']) {
      expect(isBranchName(name), name).toBe(true);
    }
  });

  it('is nothing that reads as an option, does not show as it is, or breaks the rules of git', () => {
    const names = [
      '',
      '@',
      '-x',
      '--since=x',
      'a b',
      'a~1',
      'a^',
      'a:b',
      'a?',
      'a*',
      'a[',
      'a\\b',
      'a..b',
      'a@{1}',
      'a.',
      '/a',
      'a//b',
      'a/.b',
      'a.lock/b',
      'a\tb',
      'a\u007fb',
      'a\ufeffb',
      'a\ufffdb',
      'x'.repeat(201),
    ];
    for (const name of names) expect(isBranchName(name), JSON.stringify(name)).toBe(false);
  });
});

function gitIsInstalled(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}
