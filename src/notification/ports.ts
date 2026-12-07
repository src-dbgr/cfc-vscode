import type { CfcFormat } from '../client/model/options';
import type { SettingName } from '../ids';

export type Severity = 'info' | 'warning' | 'error';

/** Something a message offers to do. */
export interface MessageAction {
  readonly title: string;
  run(): void | Promise<void>;
}

/** Shows a message to the user. It does not wait for the user: a message may stay unanswered. */
export interface Messages {
  show(severity: Severity, text: string, actions?: readonly MessageAction[]): void;
}

/**
 * What a message asks of the editor when one of its actions is taken. The notifier knows this
 * interface; the implementation with the dialogs of VS Code is given to it.
 */
export interface UserPrompts {
  /** Shows the settings of the extension, at one of them if it is named. */
  openSettings(setting?: SettingName): void;
  /** Asks for the file a document is saved to; `undefined` if the user changed their mind. An absolute path. */
  chooseSaveFile(format: CfcFormat): Promise<string | undefined>;
  openFile(file: string): void;
  revealFile(file: string): void;
  manageWorkspaceTrust(): void;
}
