import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ExtensionInternals } from '../../src/extension';
import { EXTENSION_ID } from '../../src/ids';
import type { MessageAction, Severity } from '../../src/notification/ports';

export interface Shown {
  readonly severity: Severity;
  readonly text: string;
  readonly actions: readonly MessageAction[];
}

/** What the extension did towards the user since the last `reset`. */
export class Recorder {
  readonly clipboard: string[] = [];
  readonly shown: Shown[] = [];
  /** The file the next save dialog answers with; `undefined` is a dialog that was closed. */
  saveTarget: string | undefined;
  /** The revision the next prompt answers with, and what it was offered. */
  revision: string | undefined;
  readonly suggested: string[] = [];

  reset(): void {
    this.clipboard.length = 0;
    this.shown.length = 0;
    this.suggested.length = 0;
    this.saveTarget = undefined;
    this.revision = undefined;
  }

  /** What was copied last; empty if nothing was. */
  get document(): string {
    return this.clipboard.at(-1) ?? '';
  }

  /** The one message of a run. */
  get message(): Shown {
    assert.equal(
      this.shown.length,
      1,
      `one message, got: ${JSON.stringify(this.shown.map((each) => each.text))}`,
    );
    return this.shown[0]!;
  }
}

export function extension(): vscode.Extension<ExtensionInternals> {
  const found = vscode.extensions.getExtension<ExtensionInternals>(EXTENSION_ID);
  assert.ok(found, `${EXTENSION_ID} is not installed in the test instance`);
  return found;
}

/**
 * Puts a recorder in the place of everything that reaches the user: the clipboard of whoever runs
 * the tests is never written, and no dialog waits for an answer.
 */
export async function record(): Promise<Recorder> {
  const { seams } = await extension().activate();
  const recorder = new Recorder();
  seams.clipboard = { write: (text) => Promise.resolve(void recorder.clipboard.push(text)) };
  seams.messages = {
    show: (severity, text, actions = []) => void recorder.shown.push({ severity, text, actions }),
  };
  seams.prompts = {
    openSettings: () => undefined,
    chooseSaveFile: () => Promise.resolve(recorder.saveTarget),
    openFile: () => undefined,
    revealFile: () => undefined,
    manageWorkspaceTrust: () => undefined,
  };
  seams.askRevision = (suggestion) => {
    recorder.suggested.push(suggestion);
    return Promise.resolve(recorder.revision);
  };
  return recorder;
}

const temporary: string[] = [];

/** A directory outside of the workspace for a test to write to; removed when the tests are over. */
export function temporaryDirectory(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cfc-vscode-save-'));
  temporary.push(directory);
  return directory;
}

after(() => {
  for (const directory of temporary.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

export function folderUri(index = 0): vscode.Uri {
  const folder = vscode.workspace.workspaceFolders?.[index];
  assert.ok(folder, `the workspace has no folder ${index}`);
  return folder.uri;
}

export function uri(folder: vscode.Uri, ...names: string[]): vscode.Uri {
  return vscode.Uri.joinPath(folder, ...names);
}

/** Runs a command the way the context menu of the Explorer does: with what was clicked, and all that is selected. */
export async function fromExplorer(command: string, ...selected: vscode.Uri[]): Promise<void> {
  await vscode.commands.executeCommand(command, selected[0], selected);
}
