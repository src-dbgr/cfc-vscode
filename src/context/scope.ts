import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

/** Where a document is taken from. */
export type ContextScope =
  /** Everything below the root that passes the filters. */
  | { readonly kind: 'directory'; readonly root: string }
  /**
   * A part of the root: the named files, and everything below the named directories that passes
   * the filters. Paths are relative to the root with `/` between their names.
   */
  | {
      readonly kind: 'selection';
      readonly root: string;
      readonly files: readonly string[];
      readonly directories: readonly string[];
    };

/** A file or directory the user selected, by its absolute path. */
export interface SelectedItem {
  readonly path: string;
  readonly isDirectory: boolean;
}

/** What became of a selection. */
export type ScopeResolution =
  | { readonly kind: 'resolved'; readonly scope: ContextScope }
  /** Nothing was selected. */
  | { readonly kind: 'empty' }
  /**
   * The selection belongs to several roots (two workspace folders, two repositories, a workspace
   * folder and a folder outside of it). A document has one root, and a root that held all of them
   * would be a directory nobody chose (the home directory, the root of the disk).
   */
  | { readonly kind: 'several_roots'; readonly roots: readonly string[] };

/** Tells in which repository a directory lies: its root (which may be the directory itself), or `undefined`. */
export type RepositoryLocator = (directory: string) => Promise<string | undefined>;

/**
 * The nearest directory, from `directory` upwards, that holds a `.git` entry: a directory in a
 * clone, a file in a work tree or a submodule. That is the repository as git sees it, whatever the
 * editor knows of version control, and it is where the ignore files of a project begin. Reads the
 * disk.
 */
export const gitRepository: RepositoryLocator = async (directory) => {
  for (let current = path.resolve(directory); ; current = path.dirname(current)) {
    const found = await fs.lstat(path.join(current, '.git')).then(
      () => true,
      () => false,
    );
    if (found) return current;
    if (path.dirname(current) === current) return undefined;
  }
};

/** Whether `inner` is `outer` or lies below it, as the paths are written. */
export function isWithin(outer: string, inner: string): boolean {
  const relative = path.relative(outer, inner);
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))
  );
}

/** The path of `file` from `root`, with `/` between its names on every system: what cfc takes. */
export function relativeTo(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join('/');
}

/**
 * Turns what the user selected into a {@link ContextScope}, which above all means choosing the
 * root. The root decides what cfc scans and what the paths of the document begin with. (Which
 * ignore files apply it does not decide: cfc applies those of the directories above its root, up
 * to the root of the repository, itself.)
 *
 * - **In the workspace** the root is the workspace folder that holds the item (the outermost, if
 *   one lies in another): nothing outside of it is scanned, and the paths begin with its name.
 *   Only a repository that lies in the workspace folder (a nested clone, or the folder itself) is
 *   the root instead: it is a project of its own.
 * - **Outside of the workspace** the root is the repository that holds the item, else the selected
 *   directory itself, or the directory of the selected file.
 * - **Never the home directory by way of a repository.** A repository that is, or holds, the home
 *   directory of the user (dotfiles kept in git) is not taken for a root: a run from there would
 *   scan the home directory for a project somewhere inside it.
 * - **A selection has one root.** The root is never a directory that merely happens to hold
 *   everything that was selected: a selection whose parts have different roots is refused.
 */
export class ContextScopes {
  /**
   * @param repositories how a repository is found
   * @param home the home directory of the user, the upper bound for a repository that is taken as a root
   */
  constructor(
    private readonly repositories: RepositoryLocator = gitRepository,
    private readonly home: string | undefined = os.homedir(),
  ) {}

  /**
   * @param items what is selected
   * @param workspaceFolders the folders of the workspace, absolute
   */
  async ofSelection(
    items: readonly SelectedItem[],
    workspaceFolders: readonly string[],
  ): Promise<ScopeResolution> {
    const selected = withoutNested(
      distinct(items.map((item) => ({ ...item, path: path.resolve(item.path) }))),
    );
    if (selected.length === 0) return { kind: 'empty' };

    const roots = new Set<string>();
    for (const item of selected) roots.add(await this.rootOf(item, workspaceFolders));
    if (roots.size > 1) return { kind: 'several_roots', roots: [...roots].sort() };
    const [root] = [...roots] as [string];

    // The root itself is selected: the whole of it, no restriction.
    if (selected.some((item) => item.isDirectory && item.path === root)) {
      return { kind: 'resolved', scope: { kind: 'directory', root } };
    }
    const relative = (wanted: boolean): string[] =>
      selected
        .filter((item) => item.isDirectory === wanted)
        .map((item) => relativeTo(root, item.path))
        .sort();
    return {
      kind: 'resolved',
      scope: { kind: 'selection', root, files: relative(false), directories: relative(true) },
    };
  }

  /**
   * The scope for "what has changed here": the whole root the selection belongs to, not the
   * selection. Somebody who asks what has changed means the work at hand, wherever in it the file
   * is that happens to be open or selected; the root is chosen as for the selection itself, so
   * the paths are those of every other document of it.
   */
  async ofRootOf(
    items: readonly SelectedItem[],
    workspaceFolders: readonly string[],
  ): Promise<ScopeResolution> {
    const selection = await this.ofSelection(items, workspaceFolders);
    return selection.kind === 'resolved'
      ? { kind: 'resolved', scope: { kind: 'directory', root: selection.scope.root } }
      : selection;
  }

  private async rootOf(item: SelectedItem, workspaceFolders: readonly string[]): Promise<string> {
    const directory = item.isDirectory ? item.path : path.dirname(item.path);
    const repository = await this.repositoryBelowHome(directory);
    const folder = workspaceFolders
      .map((written) => path.resolve(written))
      .sort((a, b) => a.length - b.length)
      .find((candidate) => isWithin(candidate, item.path));
    // Outside of the workspace: the repository it belongs to, else what was selected.
    if (folder === undefined) return repository ?? directory;
    // A repository in the workspace folder is a project of its own.
    return repository !== undefined && isWithin(folder, repository) ? repository : folder;
  }

  /**
   * The repository that holds a directory, unless it is, or holds, the home directory of the user.
   *
   * The two are compared as the directories they are, not as they are written: a home directory
   * may lie behind a link (`/home/me` to a network volume, `/var` to `/private/var`), and the
   * workspace may have been opened by the other name.
   */
  private async repositoryBelowHome(directory: string): Promise<string | undefined> {
    const repository = await this.repositories(directory);
    if (repository === undefined || this.home === undefined) return repository;
    return isWithin(await real(repository), await real(this.home)) ? undefined : repository;
  }
}

/**
 * The directory a path leads to, links resolved. Where the path does not exist to its end, the
 * part that exists is resolved and the rest is taken as written.
 */
async function real(written: string): Promise<string> {
  const absolute = path.resolve(written);
  for (let existing = absolute; ; existing = path.dirname(existing)) {
    try {
      return path.join(await fs.realpath(existing), path.relative(existing, absolute));
    } catch {
      if (path.dirname(existing) === existing) return absolute;
    }
  }
}

function distinct(items: readonly SelectedItem[]): SelectedItem[] {
  return [...new Map(items.map((item) => [item.path, item])).values()];
}

/** Drops what lies below a selected directory: the directory already stands for it. */
function withoutNested(items: readonly SelectedItem[]): SelectedItem[] {
  const directories = items.filter((item) => item.isDirectory).map((item) => item.path);
  return items.filter(
    (item) => !directories.some((directory) => directory !== item.path && isWithin(directory, item.path)),
  );
}
