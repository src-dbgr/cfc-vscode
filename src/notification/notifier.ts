import { CfcBinaryError, CfcFailedError, type CfcException } from '../client/model/errors';
import type { CfcFormat, ChangedFiles } from '../client/model/options';
import type { ConcatResult } from '../client/model/results';
import { Setting } from '../ids';
import * as Presentation from '../presentation/presentation';
import { Texts } from '../texts';
import type { MessageAction, Messages, UserPrompts } from './ports';

/** What a notification of a result says beyond the result. */
export interface ResultNote {
  /** What was asked for, if the document is one of the changed files: the message then says of which root and since when. */
  readonly changes?: ChangedFiles;
  /** The version of the cfc in use, if the settings have a budget of tokens and that cfc keeps none. */
  readonly budgetNotAppliedBy?: string;
}

/**
 * Tells the user what a run did or why it did not: the messages of the extension. What an action
 * of a message asks the editor for goes through {@link UserPrompts}.
 */
export class CfcNotifier {
  private readonly messages: Messages;

  constructor(
    messages: Messages,
    private readonly prompts: UserPrompts,
  ) {
    // The one way a message leaves the notifier: as plain text, whatever a file name or a message of cfc holds.
    this.messages = {
      show: (severity, text, actions) => messages.show(severity, Presentation.plain(text), actions),
    };
  }

  copied(result: ConcatResult, note: ResultNote = {}): void {
    const summary = this.summary(result, note);
    const text = note.changes
      ? Texts.copiedChanges(Presentation.changesOf(result.root, note.changes), summary)
      : Texts.copied(summary);
    this.messages.show(note.budgetNotAppliedBy ? 'warning' : 'info', text, this.budgetActions(result, note));
  }

  saved(result: ConcatResult, file: string, note: ResultNote = {}): void {
    const text = Texts.saved(Presentation.brief(Presentation.fileName(file)), this.summary(result, note));
    this.messages.show(note.budgetNotAppliedBy ? 'warning' : 'info', text, [
      { title: Texts.action.open, run: () => this.prompts.openFile(file) },
      { title: Texts.action.reveal, run: () => this.prompts.revealFile(file) },
    ]);
  }

  nothingSelected(): void {
    this.messages.show('warning', Texts.nothingSelected);
  }

  /** The selection has no root of its own; `roots` are the roots its parts belong to. */
  severalRoots(roots: readonly string[]): void {
    const named = Presentation.listed(roots.map((root) => Presentation.shownPath(root)));
    this.messages.show('warning', Texts.severalRoots(named));
  }

  /** No file passes the filters and the ignore files: nothing was copied or written. */
  nothingToEmbed(reason: {
    readonly emptyDirectories: readonly string[];
    readonly ignoreFilesAbove: readonly string[];
    readonly tokenBudget?: number;
    readonly changed?: ChangedFiles;
  }): void {
    if (reason.tokenBudget !== undefined) {
      this.messages.show('warning', Texts.nothingFits(Presentation.tokens(reason.tokenBudget)), [
        this.settingsAction(Setting.TOKEN_BUDGET),
      ]);
    } else if (reason.changed) {
      const { since } = reason.changed;
      this.messages.show(
        'info',
        since === undefined ? Texts.nothingChanged : Texts.nothingChangedSince(Presentation.brief(since)),
      );
    } else if (reason.ignoreFilesAbove.length > 0) {
      // The one reason cfc gives: the ignore file that hides everything, else the folders that are ignored.
      const named = Presentation.listed(reason.ignoreFilesAbove.map((file) => Presentation.shownPath(file)));
      this.messages.show('warning', Texts.nothingToEmbedIgnoreFiles(named));
    } else if (reason.emptyDirectories.length > 0) {
      this.messages.show(
        'warning',
        Texts.nothingToEmbedFolders(Presentation.listed(reason.emptyDirectories)),
      );
    } else {
      this.messages.show('warning', Texts.nothingToEmbed);
    }
  }

  /**
   * The changed files were asked for in a workspace that is not trusted: git, which cfc starts
   * for them, would run the filters the repository configures.
   */
  changesUntrusted(): void {
    this.messages.show('warning', Texts.changesUntrusted, [
      { title: Texts.action.manageTrust, run: () => this.prompts.manageWorkspaceTrust() },
    ]);
  }

  /** The changed files were asked for, and the cfc in use (one of the user's own, from before it could) cannot tell them. */
  changesUnsupported(version: string): void {
    this.messages.show('warning', Texts.changesUnsupported(version, Presentation.NEWER_CFC), [
      this.settingsAction(Setting.CFC_PATH),
    ]);
  }

  /**
   * The workspace is not trusted, and the cfc in use (one of the user's own, from before it could) cannot keep a
   * run to its project: nothing was run.
   */
  untrustedUnsupported(version: string): void {
    this.messages.show('warning', Texts.untrustedUnsupported(version, Presentation.KEEPING_CFC), [
      this.settingsAction(Setting.CFC_PATH),
      { title: Texts.action.manageTrust, run: () => this.prompts.manageWorkspaceTrust() },
    ]);
  }

  /** The changed files were asked for, and there is no folder and no file to tell them of. */
  noFolder(): void {
    this.messages.show('warning', Texts.noFolder);
  }

  /** A run was asked for while another one is under way. */
  busy(): void {
    this.messages.show('warning', Texts.busy);
  }

  /**
   * The document is larger than the clipboard may take. The text is the two numbers and nothing
   * else; what can be done about it is in the actions: write it to a file (which has no limit),
   * or raise the limit.
   *
   * @param limit the limit in bytes, if cfc named it
   * @param estimated about how large the document would be, if that could be found out
   */
  tooLargeForClipboard(
    limit: number | undefined,
    estimated: number | undefined,
    format: CfcFormat,
    saveInstead: (file: string) => void | Promise<void>,
  ): void {
    const text =
      limit === undefined
        ? Texts.tooLargeUnknown
        : // An estimate that reads like the limit ("about 8 MiB; the limit is 8 MiB") says nothing but the limit.
          estimated !== undefined && Presentation.size(estimated) !== Presentation.size(limit)
          ? Texts.tooLarge(Presentation.size(estimated), Presentation.size(limit))
          : Texts.tooLargeLimit(Presentation.size(limit));
    this.messages.show('warning', text, [
      {
        title: Texts.action.saveInstead,
        run: async () => {
          const file = await this.prompts.chooseSaveFile(format);
          if (file !== undefined) await saveInstead(file);
        },
      },
      this.settingsAction(Setting.MAX_CLIPBOARD_SIZE),
    ]);
  }

  failed(failure: CfcException): void {
    // What the settings can mend: the executable, and a budget of tokens that is too small.
    const actions =
      failure instanceof CfcBinaryError
        ? [this.settingsAction(Setting.CFC_PATH)]
        : failure instanceof CfcFailedError && failure.error.kind === 'token_budget_too_small'
          ? [this.settingsAction(Setting.TOKEN_BUDGET)]
          : [];
    this.messages.show('error', Presentation.failure(failure), actions);
  }

  /** Something went wrong that is no failure of cfc: a defect of the extension, said rather than swallowed. */
  unexpected(error: unknown): void {
    this.messages.show('error', Presentation.unexpected(error));
  }

  private summary(result: ConcatResult, note: ResultNote): string {
    const summary = Presentation.summary(result);
    return note.budgetNotAppliedBy === undefined
      ? summary
      : `${summary} ${Texts.summary.budgetNotApplied(note.budgetNotAppliedBy, Presentation.NEWER_CFC)}`;
  }

  private budgetActions(result: ConcatResult, note: ResultNote): MessageAction[] {
    if (note.budgetNotAppliedBy !== undefined) return [this.settingsAction(Setting.CFC_PATH)];
    return result.overBudgetCount > 0 ? [this.settingsAction(Setting.TOKEN_BUDGET)] : [];
  }

  private settingsAction(setting: (typeof Setting)[keyof typeof Setting]): MessageAction {
    return { title: Texts.action.openSettings, run: () => this.prompts.openSettings(setting) };
  }
}
