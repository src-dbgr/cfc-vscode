import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ChangedFiles } from '../client/model/options';
import { FALLBACK_BRANCH } from '../context/baseBranch';
import type { SelectedItem } from '../context/scope';
import { Command } from '../ids';
import type { CfcNotifier } from '../notification/notifier';
import type { UserPrompts } from '../notification/ports';
import type { LlmContextService } from '../services/llmContextService';
import type { SettingsSource } from '../settings/settings';
import { Texts } from '../texts';
import { isOnThisMachine } from '../ui/vscodePorts';

export interface CommandParts {
  readonly service: LlmContextService;
  readonly notifier: CfcNotifier;
  readonly prompts: UserPrompts;
  readonly settings: SettingsSource;
  /** The branch to suggest for "changes since", for the repository a directory lies in; within a time limit. */
  readonly suggestBranch: (directory: string) => Promise<string>;
  /** Asks for the revision to tell the changes from; `undefined` if the user changed their mind. */
  readonly askRevision: (suggestion: string) => Promise<string | undefined>;
}

/**
 * The commands of the extension. Each acts on the files and folders that are selected in the
 * Explorer (VS Code hands them to a command of its context menu), and where it was called
 * elsewhere (the Command Palette, a key) on the file of the editor that has the focus.
 *
 * The run uses the settings and no filter: what is selected is what is embedded.
 */
export function registerCommands(parts: CommandParts): vscode.Disposable[] {
  const { service, notifier, prompts, settings } = parts;

  const copy = async (clicked?: unknown, all?: unknown): Promise<void> => {
    const items = await selection(clicked, all);
    if (items.length === 0) {
      notifier.nothingSelected();
      return;
    }
    await service.copyToClipboard({ items });
  };

  const saveAs = async (clicked?: unknown, all?: unknown): Promise<void> => {
    const items = await selection(clicked, all);
    if (items.length === 0) {
      notifier.nothingSelected();
      return;
    }
    const file = await prompts.chooseSaveFile(settings.read(items[0]?.path).format);
    if (file !== undefined) await service.saveToFile({ items }, file);
  };

  /**
   * The changed files, as git tells them: not of what is selected, but of the whole root the
   * selection (or the file of the editor) belongs to, and with nothing selected of the folder of
   * the workspace. Whoever asks what has changed means the work at hand.
   */
  const copyChanged =
    (changes: (items: readonly SelectedItem[]) => Promise<ChangedFiles | undefined>) =>
    async (clicked?: unknown, all?: unknown): Promise<void> => {
      // Said before anything is asked of the user or read of the repository.
      if (!service.changesAvailable()) return;
      const items = await placeOfTheWork(clicked, all);
      if (items === undefined) return;
      if (items.length === 0) {
        notifier.noFolder();
        return;
      }
      const wanted = await changes(items);
      if (wanted) await service.copyToClipboard({ items, changes: wanted });
    };

  const sinceLastCommit = (items: readonly SelectedItem[]): Promise<ChangedFiles> =>
    Promise.resolve({ diff: settings.read(items[0]?.path).includeDiff });

  /** Suggests the default branch of the repository, read from its files within a time limit. */
  const sinceRevision = async (items: readonly SelectedItem[]): Promise<ChangedFiles | undefined> => {
    const first = items[0];
    const directory = first && (first.isDirectory ? first.path : path.dirname(first.path));
    const suggestion = directory === undefined ? FALLBACK_BRANCH : await parts.suggestBranch(directory);
    const since = await parts.askRevision(suggestion);
    return since === undefined ? undefined : { since, diff: settings.read(first?.path).includeDiff };
  };

  return [
    vscode.commands.registerCommand(Command.COPY, copy),
    vscode.commands.registerCommand(Command.SAVE_AS, saveAs),
    vscode.commands.registerCommand(Command.COPY_CHANGED, copyChanged(sinceLastCommit)),
    vscode.commands.registerCommand(Command.COPY_CHANGED_SINCE, copyChanged(sinceRevision)),
  ];
}

/** Asks for a revision in an input box that is filled with the suggestion. */
export async function askRevision(suggestion: string): Promise<string | undefined> {
  const revision = await vscode.window.showInputBox({
    title: Texts.since.title,
    prompt: Texts.since.prompt,
    placeHolder: Texts.since.placeholder,
    value: suggestion,
    ignoreFocusOut: true,
    validateInput: revisionProblem,
  });
  return revision?.trim();
}

/**
 * Why a text is no revision to ask cfc about, or `undefined`. What a revision is, git says when
 * the run is made; one that begins with `-` is refused here and again by cfc, and is written as
 * the value of its option like every other.
 */
export function revisionProblem(text: string): string | undefined {
  const revision = text.trim();
  if (revision === '') return Texts.since.empty;
  return revision.startsWith('-') ? Texts.since.option : undefined;
}

/**
 * What a command acts on: the resources VS Code hands a command of the Explorer's context menu
 * (the one that was clicked, and all that are selected), else the file of the active editor. Only
 * what cfc can read: files and folders of this machine.
 */
async function selection(clicked: unknown, all: unknown): Promise<SelectedItem[]> {
  const fromMenu = Array.isArray(all) && all.length > 0 ? all : clicked === undefined ? [] : [clicked];
  const uris = fromMenu.filter((each): each is vscode.Uri => each instanceof vscode.Uri);
  if (uris.length === 0) {
    const active = vscode.window.activeTextEditor?.document.uri;
    if (active && !vscode.window.activeTextEditor?.document.isUntitled) uris.push(active);
  }
  const items: SelectedItem[] = [];
  for (const uri of uris.filter(isOnThisMachine)) {
    try {
      const stat = await vscode.workspace.fs.stat(uri);
      // A link to a folder is a folder here; cfc says what it makes of it.
      items.push({ path: uri.fsPath, isDirectory: (stat.type & vscode.FileType.Directory) !== 0 });
    } catch {
      // Gone since it was selected: nothing cfc could embed.
    }
  }
  return items;
}

/**
 * Where "what has changed" is asked: the selection or the file of the editor, else the folder of
 * the workspace; with several folders and nothing to go by, the user is asked which. Empty if
 * there is no folder at all; `undefined` if the user changed their mind.
 */
async function placeOfTheWork(clicked: unknown, all: unknown): Promise<SelectedItem[] | undefined> {
  const selected = await selection(clicked, all);
  if (selected.length > 0) return selected;
  const folders = (vscode.workspace.workspaceFolders ?? []).filter((folder) => isOnThisMachine(folder.uri));
  if (folders.length <= 1) return folders.map((folder) => ({ path: folder.uri.fsPath, isDirectory: true }));
  const folder = await vscode.window.showWorkspaceFolderPick({ ignoreFocusOut: true });
  if (!folder) return undefined;
  return isOnThisMachine(folder.uri) ? [{ path: folder.uri.fsPath, isDirectory: true }] : [];
}
