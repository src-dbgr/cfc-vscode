import { constants as fsConstants } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { gitRepository, type RepositoryLocator } from './scope';

/** What is suggested where the repository tells nothing: the usual name of a default branch. */
export const FALLBACK_BRANCH = 'main';

/** As long as a ref, or the path a `.git` file names, is read to be. */
export const MAX_LINE_BYTES = 4096;

/** As large a `packed-refs` as is searched: some hundred thousand refs. */
export const MAX_PACKED_REFS_BYTES = 32 * 1024 * 1024;

/** As long as a prompt waits for a suggestion. */
export const SUGGESTION_TIMEOUT_MS = 500;

const MAX_NAME_LENGTH = 200;
const REMOTE_PREFIX = 'refs/remotes/origin/';
const USUAL_NAMES = ['main', 'master'];

/**
 * The branch the work of a repository is usually compared with: what "the changes since…"
 * suggests. It is read from the files of the repository, as the repository itself is found:
 * whatever the editor knows of version control, and without running git. It is a suggestion for a
 * field the user may overwrite; cfc and git decide what a revision is.
 *
 * In this order: the branch `origin/HEAD` points to (the default branch of the remote, as a clone
 * records it), under its local name if there is a local branch of that name, else as
 * `origin/<name>`; then a local `main`, then a local `master`; then {@link FALLBACK_BRANCH}.
 *
 * **A repository is somebody else's files.** It may have been made to be opened, so nothing in it
 * is trusted to be what git would have written:
 *
 * - Only regular files are read, and a link is not followed to one: a ref that is a FIFO would
 *   keep whoever opens it waiting for ever, and a link may lead to a device or to a file of any
 *   size.
 * - What is read is bounded: of a ref its first line, which has to end within
 *   {@link MAX_LINE_BYTES}, and `packed-refs` only up to {@link MAX_PACKED_REFS_BYTES} (beyond
 *   that the branch is taken as not packed).
 * - A name is suggested only if git could have given it to a branch ({@link isBranchName}); what
 *   `origin/HEAD` says otherwise is as if it said nothing.
 * - The whole of it has a time limit where a person waits for it ({@link suggestInTime}).
 */
export class BaseBranch {
  constructor(private readonly repositories: RepositoryLocator = gitRepository) {}

  /**
   * {@link suggest} within a time limit; {@link FALLBACK_BRANCH} if the disk does not answer in
   * time (a network volume, a file that is not what it was a moment ago). For a prompt that is not
   * to wait for a repository.
   */
  async suggestInTime(directory: string, timeoutMs = SUGGESTION_TIMEOUT_MS): Promise<string> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve(FALLBACK_BRANCH), timeoutMs);
    });
    try {
      return await Promise.race([this.suggest(directory).catch(() => FALLBACK_BRANCH), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Reads the disk. */
  async suggest(directory: string): Promise<string> {
    const repository = await this.repositories(path.resolve(directory));
    const refs = repository === undefined ? undefined : await refsDirectory(repository);
    if (refs === undefined) return FALLBACK_BRANCH;

    // packed-refs may be megabytes: it is read once for all the branches that are looked for, and only if one is.
    let packed: Promise<Buffer | undefined> | undefined;
    const hasBranch = (name: string): Promise<boolean> =>
      isBranch(refs, name, () => (packed ??= read(path.join(refs, 'packed-refs'), MAX_PACKED_REFS_BYTES)));

    const head = await firstLine(path.join(refs, 'refs', 'remotes', 'origin', 'HEAD'));
    const target = head?.replace(/^ref:/, '').trim();
    if (target?.startsWith(REMOTE_PREFIX)) {
      const remote = target.slice(REMOTE_PREFIX.length);
      if (isBranchName(remote)) return (await hasBranch(remote)) ? remote : `origin/${remote}`;
    }
    for (const name of USUAL_NAMES) {
      if (await hasBranch(name)) return name;
    }
    return FALLBACK_BRANCH;
  }
}

/**
 * Whether `name` could be the name of a branch, by the rules of `git check-ref-format`: no control
 * character, no blank, none of `~^:?*[\`, no `..`, no `@{`, no empty part, no part that begins
 * with a dot or ends with `.lock`, no dot at its end, and not `@`. On top of them: it does not
 * begin with `-` (it would read as an option), is of a length a person would give a branch, and
 * holds no character that a field would not show as it is: the format characters of Unicode
 * (those that turn the direction of writing, those of no width, the byte order mark) and the
 * replacement character, which stands for bytes that were no text. Git allows those; a suggestion
 * somebody is to read and confirm does not.
 */
export function isBranchName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= MAX_NAME_LENGTH &&
    name !== '@' &&
    !name.startsWith('-') &&
    !name.endsWith('.') &&
    !name.includes('..') &&
    !name.includes('@{') &&
    // eslint-disable-next-line no-control-regex -- control characters are exactly what is refused
    !/[\u0000-\u001f\u007f ~^:?*[\\\p{Cf}\ufffd]/u.test(name) &&
    name.split('/').every((part) => part !== '' && !part.startsWith('.') && !part.endsWith('.lock'))
  );
}

/**
 * Where the repository keeps its branches: `.git` itself in a clone; for a work tree or a
 * submodule, whose `.git` is a file that names a directory, the directory that one shares its
 * branches with (`commondir`), or itself.
 */
async function refsDirectory(repository: string): Promise<string | undefined> {
  const entry = path.join(repository, '.git');
  const stats = await fs.lstat(entry).catch(() => undefined);
  if (stats?.isDirectory()) return entry;
  const named = (await firstLine(entry))?.replace(/^gitdir:/, '').trim();
  if (!named) return undefined;
  const own = path.resolve(repository, named);
  const common = (await firstLine(path.join(own, 'commondir')))?.trim();
  return common ? path.resolve(own, common) : own;
}

async function isBranch(
  refs: string,
  name: string,
  packedRefs: () => Promise<Buffer | undefined>,
): Promise<boolean> {
  const ref = `refs/heads/${name}`;
  if (await isRegularFile(path.join(refs, ...ref.split('/')))) return true;
  // A branch that was not touched for a while has no file of its own: it is a line of packed-refs, "<hash> <ref>".
  const packed = await packedRefs();
  if (packed === undefined) return false;
  return (
    packed.includes(` ${ref}\n`) ||
    packed.includes(` ${ref}\r\n`) ||
    packed.subarray(-(ref.length + 1)).equals(Buffer.from(` ${ref}`))
  );
}

/** A file as git writes one: no link, no directory, nothing that is opened at a price (a FIFO, a device). */
async function isRegularFile(file: string): Promise<boolean> {
  return fs.lstat(file).then(
    (stats) => stats.isFile(),
    () => false,
  );
}

// Both flags are missing where the system has none (Windows): the look before the open is what holds there.
const optionalFlags: Partial<typeof fsConstants> = fsConstants;
const READ_FLAGS = fsConstants.O_RDONLY | (optionalFlags.O_NOFOLLOW ?? 0) | (optionalFlags.O_NONBLOCK ?? 0);

/**
 * Reads the beginning of a regular file: at most `maxBytes` of it, and its size. `undefined` if
 * there is no such file. A link is not opened (also not one that took the place of the file since
 * it was looked at), and the open does not wait for a writer where the file turned into a FIFO.
 */
async function readStart(
  file: string,
  maxBytes: number,
): Promise<{ bytes: Buffer; size: number } | undefined> {
  if (!(await isRegularFile(file))) return undefined;
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, READ_FLAGS);
    const stats = await handle.stat();
    if (!stats.isFile()) return undefined;
    const buffer = Buffer.alloc(Math.min(stats.size, maxBytes));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return { bytes: buffer.subarray(0, bytesRead), size: stats.size };
  } catch {
    return undefined;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/** The content of a regular file of at most `maxBytes`; `undefined` if there is no such file or it is larger. */
async function read(file: string, maxBytes: number): Promise<Buffer | undefined> {
  const start = await readStart(file, maxBytes);
  return start && start.size <= maxBytes ? start.bytes : undefined;
}

/**
 * The first line of a small file; `undefined` if there is no such file, or if its first line does
 * not end within {@link MAX_LINE_BYTES} (no ref and no `gitdir` is that long).
 */
async function firstLine(file: string): Promise<string | undefined> {
  const start = await readStart(file, MAX_LINE_BYTES + 1);
  if (!start) return undefined;
  const text = start.bytes.toString('utf8');
  const end = text.indexOf('\n');
  // A line that fills what was read may go on: it is not taken by its beginning.
  if (end < 0 && start.bytes.length > MAX_LINE_BYTES) return undefined;
  return (end < 0 ? text : text.slice(0, end)).replace(/\r$/, '');
}
