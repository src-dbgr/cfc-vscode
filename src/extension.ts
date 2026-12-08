import * as vscode from 'vscode';
import { CachingBinaryProvider } from './client/binary/provider';
import { CfcClient } from './client/client';
import { CfcExecutor } from './client/exec/executor';
import { NodeProcessRunner } from './client/process/nodeRunner';
import { askRevision, registerCommands } from './commands/commands';
import { BaseBranch } from './context/baseBranch';
import { ContextGenerator } from './context/generator';
import { CfcNotifier } from './notification/notifier';
import type { Messages, UserPrompts } from './notification/ports';
import { LlmContextService } from './services/llmContextService';
import type { Clipboard } from './services/ports';
import { ContextRequestResolver } from './services/requestResolver';
import {
  VscodeClipboard,
  VscodeMessages,
  VscodeProgress,
  VscodePrompts,
  VscodeSettings,
  VscodeWorkspace,
} from './ui/vscodePorts';

/**
 * What `activate` returns. It is for the tests of this extension, which run inside VS Code and
 * must not write the clipboard of whoever runs them or wait for a dialog; it is no interface for
 * other extensions and may change with any version.
 */
export interface ExtensionInternals {
  /** The parts that reach the user. A test puts its own in their place. */
  readonly seams: {
    clipboard: Clipboard;
    messages: Messages;
    prompts: UserPrompts;
    askRevision: (suggestion: string) => Promise<string | undefined>;
  };
  readonly client: CfcClient;
}

/**
 * The composition root: puts the parts together and registers the commands. Nothing runs here:
 * the extension is activated by its first command, and cfc is asked what it is by the first run.
 */
export function activate(context: vscode.ExtensionContext): ExtensionInternals {
  const settings = new VscodeSettings();
  const executor = new CfcExecutor(new NodeProcessRunner());
  const binaries = new CachingBinaryProvider(executor, () => settings.read().cfcPath, {
    extensionPath: context.extensionPath,
    storagePath: context.globalStorageUri.fsPath,
  });
  const client = new CfcClient(binaries, executor);

  const seams: ExtensionInternals['seams'] = {
    clipboard: new VscodeClipboard(),
    messages: new VscodeMessages(),
    prompts: new VscodePrompts(),
    askRevision,
  };
  // The seams are looked up at every call, so that what a test puts there is what is used.
  const messages: Messages = { show: (...shown) => seams.messages.show(...shown) };
  const prompts: UserPrompts = {
    openSettings: (setting) => seams.prompts.openSettings(setting),
    chooseSaveFile: (format) => seams.prompts.chooseSaveFile(format),
    openFile: (file) => seams.prompts.openFile(file),
    revealFile: (file) => seams.prompts.revealFile(file),
    manageWorkspaceTrust: () => seams.prompts.manageWorkspaceTrust(),
  };
  const notifier = new CfcNotifier(messages, prompts);
  const baseBranch = new BaseBranch();
  const service = new LlmContextService({
    client,
    generator: new ContextGenerator(client),
    resolver: new ContextRequestResolver(),
    settings,
    workspace: new VscodeWorkspace(),
    progress: new VscodeProgress(),
    clipboard: { write: (text) => seams.clipboard.write(text) },
    notifier,
  });

  context.subscriptions.push(
    service,
    ...registerCommands({
      service,
      notifier,
      prompts,
      settings,
      suggestBranch: (directory) => baseBranch.suggestInTime(directory),
      askRevision: (suggestion) => seams.askRevision(suggestion),
    }),
  );
  return { seams, client };
}

export function deactivate(): void {
  // Nothing beyond what VS Code disposes of: the service, which ends a cfc that is still at work, and the commands.
}
