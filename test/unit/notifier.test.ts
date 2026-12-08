import { describe, expect, it } from 'vitest';
import {
  CfcBinaryError,
  CfcFailedError,
  CfcProtocolError,
  type BinaryProblem,
} from '../../src/client/model/errors';
import type { ConcatResult } from '../../src/client/model/results';
import { CfcNotifier } from '../../src/notification/notifier';
import type { UserPrompts } from '../../src/notification/ports';
import * as Presentation from '../../src/presentation/presentation';

/** What VS Code makes a link of in the text of a notification: its own pattern (`parseLinkedText`). */
const LINK = /\[([^\]]+)\]\(((?:https?:\/\/|command:|file:)[^)\s]+)(?: (["'])(.+?)(\3))?\)/i;

/** What is not to reach a notification as it is: control characters, and characters that do not show or turn the text. */
const UNSEEN = /[\p{Cc}\u2028\u2029]|(?<!\])\u200b|(?!\u200b)\p{Cf}/u;

/** A name somebody chose to be shown: a link that runs a command, a line feed, and a turn of the direction of writing. */
const EVIL =
  '[click](command:workbench.action.terminal.sendSequence?%7B%22text%22%3A%22id%22%7D)\n\u202egnp.exe\u0007';
const EVIL_PATH = `/home/me/${EVIL}/${EVIL}.txt`;

const prompts: UserPrompts = {
  openSettings: () => undefined,
  chooseSaveFile: () => Promise.resolve(undefined),
  openFile: () => undefined,
  revealFile: () => undefined,
  manageWorkspaceTrust: () => undefined,
};

/** Every message the notifier can show, each with the name wherever a text of somebody else goes. */
function everyMessage(): string[] {
  const shown: string[] = [];
  const notifier = new CfcNotifier({ show: (_severity, text) => shown.push(text) }, prompts);
  const skipped = (reason: string) => ({
    path: EVIL_PATH,
    relativePath: EVIL,
    displayPath: `project/${EVIL}`,
    inDocument: false,
    skipped: { reason: reason as never, wireReason: EVIL, message: EVIL },
  });
  const result: ConcatResult = {
    root: EVIL_PATH,
    format: 'plain',
    bytes: 10,
    tokens: { encoding: EVIL, count: 3 },
    embeddedCount: 1,
    skippedCount: 7,
    files: [
      skipped('binary'),
      skipped('other'),
      skipped('deleted'),
      skipped('link_out_of_project'),
      skipped('special_file'),
      skipped('vcs_metadata'),
    ],
    warnings: [
      { kind: 'ignored_from_above', wireKind: EVIL, message: EVIL, path: EVIL_PATH },
      { kind: 'output_in_project', wireKind: EVIL, message: EVIL, path: EVIL_PATH },
      { kind: 'other', wireKind: EVIL, message: EVIL },
    ],
    tokenBudget: 1000,
    overBudgetCount: 1,
    deletedCount: 1,
  };
  notifier.copied(result);
  notifier.copied(result, { changes: { since: EVIL, diff: true }, budgetNotAppliedBy: EVIL });
  notifier.saved(result, EVIL_PATH, { budgetNotAppliedBy: EVIL });
  notifier.nothingSelected();
  notifier.severalRoots([EVIL_PATH, `/work/${EVIL}`]);
  notifier.nothingToEmbed({ emptyDirectories: [EVIL, EVIL], ignoreFilesAbove: [] });
  notifier.nothingToEmbed({ emptyDirectories: [], ignoreFilesAbove: [EVIL_PATH] });
  notifier.nothingToEmbed({ emptyDirectories: [], ignoreFilesAbove: [] });
  notifier.nothingToEmbed({ emptyDirectories: [], ignoreFilesAbove: [], tokenBudget: 5 });
  notifier.nothingToEmbed({
    emptyDirectories: [],
    ignoreFilesAbove: [],
    changed: { since: EVIL, diff: false },
  });
  notifier.nothingToEmbed({ emptyDirectories: [], ignoreFilesAbove: [], changed: { diff: false } });
  notifier.changesUntrusted();
  notifier.changesUnsupported(EVIL);
  notifier.untrustedUnsupported(EVIL);
  notifier.noFolder();
  notifier.busy();
  notifier.tooLargeForClipboard(10, 20, 'plain', () => undefined);
  notifier.tooLargeForClipboard(10, undefined, 'plain', () => undefined);
  notifier.tooLargeForClipboard(undefined, undefined, 'plain', () => undefined);
  for (const kind of ['usage', 'git', 'invalid_revision', 'invalid_pattern', 'io', 'unknown'] as const) {
    notifier.failed(
      new CfcFailedError({ kind, wireKind: EVIL, message: EVIL, path: EVIL_PATH, pattern: EVIL }, 1),
    );
  }
  // What a program that is no cfc wrote to standard error ends up in this message.
  notifier.failed(new CfcProtocolError(`The cfc output is not JSON (exit code 1): ${EVIL}`));
  const problems: BinaryProblem[] = [
    { kind: 'custom_not_found', path: EVIL_PATH },
    { kind: 'custom_not_executable', path: EVIL_PATH },
    { kind: 'unsupported_platform', platform: EVIL, arch: EVIL },
    { kind: 'bundle_missing', expectedAt: EVIL_PATH },
    { kind: 'install_failed', path: EVIL_PATH, detail: EVIL },
    { kind: 'not_runnable', path: EVIL_PATH, detail: EVIL },
    { kind: 'incompatible_schema', path: EVIL_PATH, found: 2, supported: 1 },
    { kind: 'too_old', path: EVIL_PATH, version: EVIL, minimum: '0.7.0', missing: [EVIL] },
  ];
  for (const problem of problems) notifier.failed(new CfcBinaryError(problem));
  notifier.unexpected(new Error(EVIL));
  return shown;
}

describe('a text somebody else wrote', () => {
  it('is in the way of this test: the name is a link, and holds what does not show', () => {
    expect(EVIL).toMatch(LINK);
    expect(EVIL).toMatch(UNSEEN);
  });

  it('never becomes a link or an unseen character in a message, whichever message it is', () => {
    const messages = everyMessage();
    expect(messages.length).toBeGreaterThan(30);
    // The name is in the messages: the test is about texts that carry it.
    expect(messages.filter((message) => message.includes('click')).length).toBeGreaterThan(20);
    for (const message of messages) {
      expect(message, message).not.toMatch(LINK);
      expect(message, message).not.toMatch(UNSEEN);
    }
  });

  it('never becomes a link in the progress of a run or in what goes wrong', () => {
    const texts = [
      Presentation.progress({ event: 'file', index: 1, total: 2, displayPath: `project/${EVIL}`, bytes: 1 })
        ?.message ?? '',
      Presentation.unexpected(new Error(EVIL)),
      Presentation.unexpected(EVIL),
    ];
    for (const text of texts) {
      expect(text).toContain('click');
      expect(text).not.toMatch(LINK);
      expect(text).not.toMatch(UNSEEN);
    }
  });

  it('is shown as it reads: brackets stay, a line feed and a turn of direction are written out', () => {
    expect(Presentation.plain('[a](command:git.sync).png')).toBe('[a]\u200b(command:git.sync).png');
    expect(Presentation.plain('new\nline\ttab\r')).toBe('new\\nline\\ttab\\r');
    expect(Presentation.plain('x\u202egnp.exe')).toBe('x\\u{202e}gnp.exe');
    expect(Presentation.plain('a\u200bb\u2028c\ufeff')).toBe('a\\u{200b}b\\u{2028}c\\u{feff}');
    expect(Presentation.plain('größe · 3 files… ~/dev')).toBe('größe · 3 files… ~/dev');
  });

  it('is not changed by being made plain twice', () => {
    for (const text of [EVIL, '[a][b](c)', ']]', 'a]\u200b\u200b(b)']) {
      expect(Presentation.plain(Presentation.plain(text))).toBe(Presentation.plain(text));
    }
  });

  it('is no link either where its two halves come from two parts of a message', () => {
    const joined = Presentation.plain(`${Presentation.plain('[a]')}${Presentation.plain('(command:x)')}`);
    expect(joined).not.toMatch(LINK);
    expect(Presentation.plain('[a]' + '(https://example.com)')).not.toMatch(LINK);
  });
});
