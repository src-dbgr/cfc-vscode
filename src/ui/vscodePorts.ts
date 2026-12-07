import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { FORMATS, type CfcFormat } from '../client/model/options';
import { SETTINGS_SECTION, settingId, type SettingName } from '../ids';
import type { MessageAction, Messages, Severity, UserPrompts } from '../notification/ports';
import type { Clipboard, ProgressReporter, ProgressRunner, Workspace } from '../services/ports';
import { settingsFrom, type CfcSettings, type SettingsSource } from '../settings/settings';
import { Texts } from '../texts';

/*
 * The parts of the extension that are VS Code: its messages, dialogs, progress, clipboard and
 * configuration, each behind the interface the rest of the extension knows.
 */

/**
 * Whether a resource is a file cfc can read: one of the machine the extension runs on. That is
 * the local disk, and for a window that is connected to another machine (SSH, a container, WSL),
 * where the extension runs on that machine, the disk there.
 */
export function isOnThisMachine(uri: vscode.Uri): boolean {
  return uri.scheme === 'file' || (uri.scheme === 'vscode-remote' && vscode.env.remoteName !== undefined);
}

export class VscodeMessages implements Messages {
  show(severity: Severity, text: string, actions: readonly MessageAction[] = []): void {
    const titles = actions.map((action) => action.title);
    const shown =
      severity === 'error'
        ? vscode.window.showErrorMessage(text, ...titles)
        : severity === 'warning'
          ? vscode.window.showWarningMessage(text, ...titles)
          : vscode.window.showInformationMessage(text, ...titles);
    // Not awaited by the caller: a message may stay unanswered for as long as the user likes.
    void shown.then(async (chosen) => {
      try {
        await actions.find((action) => action.title === chosen)?.run();
      } catch (error) {
        void vscode.window.showErrorMessage(
          `${Texts.failure.unexpected}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    });
  }
}

export class VscodePrompts implements UserPrompts {
  openSettings(setting?: SettingName): void {
    const query = setting ? settingId(setting) : `@ext:${SETTINGS_SECTION}`;
    void vscode.commands.executeCommand('workbench.action.openSettings', query);
  }

  /**
   * The dialog opens in the home directory, outside the workspace: a document that is saved into
   * the project would be embedded by the next run.
   */
  async chooseSaveFile(format: CfcFormat): Promise<string | undefined> {
    const { fileExtension } = FORMATS[format];
    const suggested = path.join(os.homedir(), `${Texts.save.defaultName}.${fileExtension}`);
    const anchor = vscode.workspace.workspaceFolders?.[0]?.uri;
    // In a window that is connected to another machine the file is one of that machine, as cfc writes it there.
    const defaultUri =
      anchor && anchor.scheme !== 'file' && isOnThisMachine(anchor)
        ? anchor.with({ path: suggested.split(path.sep).join('/') })
        : vscode.Uri.file(suggested);
    const chosen = await vscode.window.showSaveDialog({
      title: Texts.save.title,
      saveLabel: Texts.save.button,
      defaultUri,
      filters: { [format]: [fileExtension], '*': ['*'] },
    });
    if (!chosen) return undefined;
    if (!isOnThisMachine(chosen)) {
      void vscode.window.showWarningMessage(Texts.save.notLocal);
      return undefined;
    }
    return chosen.fsPath;
  }

  openFile(file: string): void {
    void vscode.window.showTextDocument(this.uriOf(file)).then(undefined, (error: unknown) => {
      void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    });
  }

  revealFile(file: string): void {
    void vscode.commands.executeCommand('revealFileInOS', this.uriOf(file));
  }

  manageWorkspaceTrust(): void {
    void vscode.commands.executeCommand('workbench.trust.manage');
  }

  private uriOf(file: string): vscode.Uri {
    const anchor = vscode.workspace.workspaceFolders?.[0]?.uri;
    return anchor && anchor.scheme !== 'file' && isOnThisMachine(anchor)
      ? anchor.with({ path: file.split(path.sep).join('/') })
      : vscode.Uri.file(file);
  }
}

export class VscodeProgress implements ProgressRunner {
  run<T>(title: string, task: (signal: AbortSignal, progress: ProgressReporter) => Promise<T>): Promise<T> {
    return Promise.resolve(
      vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title, cancellable: true },
        (progress, token) => {
          const controller = new AbortController();
          const subscription = token.onCancellationRequested(() => controller.abort());
          if (token.isCancellationRequested) controller.abort();
          let reported = 0;
          const reporter: ProgressReporter = {
            report(message, fraction) {
              // VS Code adds up what it is told: the step from where the bar is to where it is to be.
              const percent =
                fraction === undefined ? reported : Math.max(reported, Math.min(100, fraction * 100));
              progress.report({ message, increment: percent - reported });
              reported = percent;
            },
          };
          return task(controller.signal, reporter).finally(() => {
            subscription.dispose();
          });
        },
      ),
    );
  }
}

export class VscodeClipboard implements Clipboard {
  async write(text: string): Promise<void> {
    await vscode.env.clipboard.writeText(text);
  }
}

export class VscodeWorkspace implements Workspace {
  folders(): readonly string[] {
    return (vscode.workspace.workspaceFolders ?? [])
      .filter((folder) => isOnThisMachine(folder.uri))
      .map((folder) => folder.uri.fsPath);
  }

  isTrusted(): boolean {
    return vscode.workspace.isTrusted;
  }
}

/**
 * The settings as VS Code holds them: for a file or folder, with what its workspace folder says
 * of it. In a workspace that is not trusted VS Code leaves out what the workspace says of the
 * settings the manifest lists as restricted.
 */
export class VscodeSettings implements SettingsSource {
  read(resource?: string): CfcSettings {
    const scope = resource === undefined ? undefined : this.uriOf(resource);
    const configuration = vscode.workspace.getConfiguration(SETTINGS_SECTION, scope);
    return settingsFrom((name) => configuration.get<unknown>(name));
  }

  private uriOf(file: string): vscode.Uri {
    const folder = (vscode.workspace.workspaceFolders ?? []).find((candidate) => {
      const relative = path.relative(candidate.uri.fsPath, file);
      return isOnThisMachine(candidate.uri) && !relative.startsWith('..') && !path.isAbsolute(relative);
    });
    return folder
      ? vscode.Uri.joinPath(folder.uri, ...path.relative(folder.uri.fsPath, file).split(path.sep))
      : vscode.Uri.file(file);
  }
}
