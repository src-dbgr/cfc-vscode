import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { Command, SETTINGS_SECTION, Setting, type SettingName } from '../../src/ids';
import {
  extension,
  folderUri,
  fromExplorer,
  record,
  temporaryDirectory,
  uri,
  type Recorder,
} from './support';

describe('the extension in a folder', () => {
  let recorder: Recorder;
  let root: vscode.Uri;
  const isRepository = () => fs.existsSync(path.join(root.fsPath, '.git'));
  const configuration = () => vscode.workspace.getConfiguration(SETTINGS_SECTION, root);

  it('is not loaded before one of its commands is called', () => {
    assert.equal(extension().isActive, false);
  });

  it('is loaded by its first command, which copies nothing where nothing is selected', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand(Command.COPY);
    assert.equal(extension().isActive, true);
  });

  describe('once it is loaded', () => {
    before(async () => {
      recorder = await record();
      root = folderUri();
    });

    beforeEach(() => recorder.reset());

    /** Sets a setting for the test that calls it; it is taken back after the test. */
    const changed: [SettingName, vscode.ConfigurationTarget][] = [];
    const set = async (
      name: SettingName,
      value: unknown,
      target: vscode.ConfigurationTarget,
    ): Promise<void> => {
      changed.push([name, target]);
      await configuration().update(name, value, target);
    };
    const forFolder = vscode.ConfigurationTarget.WorkspaceFolder;
    const forUser = vscode.ConfigurationTarget.Global;

    afterEach(async () => {
      for (const [name, target] of changed.splice(0)) await configuration().update(name, undefined, target);
    });

    it('says that nothing is selected, and leaves the clipboard as it is', async () => {
      await vscode.commands.executeCommand(Command.COPY);
      assert.deepEqual(recorder.clipboard, []);
      assert.match(recorder.message.text, /^Nothing selected/);
    });

    it('copies a selection of a file and a folder as one document, with the bundled cfc', async () => {
      await fromExplorer(Command.COPY, uri(root, 'README.md'), uri(root, 'src'));

      const document = recorder.document;
      assert.equal(recorder.clipboard.length, 1);
      assert.match(document, /# Project/);
      assert.match(document, /alpha/);
      assert.match(document, /📁 sub/);
      assert.doesNotMatch(document, /# Guide/);
      assert.equal(recorder.message.severity, 'info');
      assert.match(
        recorder.message.text,
        /^LLM context copied: 4 files · \d+(\.\d+)? (B|KiB) · [\d,]+ tokens \(cl100k_base\)\.$/,
      );
    });

    it('copies the file of the editor where the command is called from the palette', async () => {
      await vscode.window.showTextDocument(uri(root, 'src', 'sub', 'a.txt'));
      await vscode.commands.executeCommand(Command.COPY);
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      assert.match(recorder.document, /alpha/);
      assert.match(recorder.message.text, /^LLM context copied: 1 file /);
    });

    it('copies the whole folder when the folder of the workspace is selected, ignore files respected', async () => {
      await fromExplorer(Command.COPY, root);
      const document = recorder.document;
      assert.match(document, /# Guide/);
      assert.doesNotMatch(document, /build output/);
      assert.doesNotMatch(document, /debug\.log/);
    });

    it('does not touch the clipboard when the selection holds no file to embed', async () => {
      await fromExplorer(Command.COPY, uri(root, 'target'));
      assert.deepEqual(recorder.clipboard, []);
      assert.equal(recorder.message.severity, 'warning');
      assert.match(recorder.message.text, /^No file to embed: project.target is ignored\./);
    });

    it('lays the document out as the settings say', async () => {
      await set(Setting.FORMAT, 'markdown', forFolder);
      await set(Setting.INCLUDE_TREE, false, forFolder);
      await fromExplorer(Command.COPY, uri(root, 'src', 'sub'));
      const document = recorder.document;
      assert.match(document, /```/);
      assert.doesNotMatch(document, /📁/);
    });

    it('keeps a token budget, and says how many files were left out', async () => {
      await set(Setting.TOKEN_BUDGET, '150', forFolder);
      fs.writeFileSync(path.join(root.fsPath, 'docs', 'long.md'), 'word '.repeat(3000));
      try {
        await fromExplorer(Command.COPY, uri(root, 'docs'));
      } finally {
        fs.rmSync(path.join(root.fsPath, 'docs', 'long.md'));
      }
      assert.match(recorder.document, /# Guide/);
      assert.match(recorder.message.text, /1 file left out to fit 150 tokens\./);
    });

    it('reads a link wherever it leads: the workspace is trusted, and cfc is not asked to keep to it', async function () {
      const elsewhere = path.join(temporaryDirectory(), 'notes.txt');
      fs.writeFileSync(elsewhere, 'not of the project\n');
      const linked = path.join(root.fsPath, 'linked');
      fs.mkdirSync(linked);
      try {
        try {
          fs.symlinkSync(elsewhere, path.join(linked, 'notes.txt'));
        } catch {
          // On Windows a link takes a right a test run need not have.
          this.skip();
        }
        await fromExplorer(Command.COPY, uri(root, 'linked'));
      } finally {
        fs.rmSync(linked, { recursive: true, force: true });
      }
      assert.match(recorder.document, /not of the project/);
      assert.match(recorder.message.text, /^LLM context copied: 1 file /);
    });

    it('shows a file name that is written like a link as text, not as a link that runs a command', async function () {
      // A colon is no part of a file name on Windows.
      if (process.platform === 'win32') this.skip();
      const name = '[click me](command:workbench.action.quit).bin';
      fs.writeFileSync(path.join(root.fsPath, name), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]));
      try {
        await fromExplorer(Command.COPY, uri(root, 'README.md'), uri(root, name));
      } finally {
        fs.rmSync(path.join(root.fsPath, name));
      }
      const { text } = recorder.message;
      assert.match(text, /Skipped 1: \[click me\]/);
      // What VS Code makes a link of in a notification (its own pattern).
      assert.doesNotMatch(
        text,
        /\[([^\]]+)\]\(((?:https?:\/\/|command:|file:)[^)\s]+)(?: (["'])(.+?)(\3))?\)/i,
      );
    });

    it('offers to save a document that is too large for the clipboard, and saves it', async () => {
      await set(Setting.MAX_CLIPBOARD_SIZE, '64', forUser);
      await fromExplorer(Command.COPY, uri(root, 'src'));
      assert.deepEqual(recorder.clipboard, []);
      const tooLarge = recorder.message;
      assert.match(tooLarge.text, /^Too large for the clipboard: about [\d.]+ (B|KiB); the limit is 64 B\.$/);
      assert.deepEqual(
        tooLarge.actions.map((action) => action.title),
        ['Save instead…', 'Open Settings'],
      );

      const target = path.join(temporaryDirectory(), 'instead.txt');
      recorder.reset();
      recorder.saveTarget = target;
      await tooLarge.actions[0]?.run();
      assert.match(fs.readFileSync(target, 'utf8'), /alpha/);
      assert.match(recorder.message.text, /^LLM context saved to instead\.txt: /);
    });

    it('saves a selection to the file the dialog names, and nothing when the dialog is closed', async () => {
      const directory = temporaryDirectory();
      await fromExplorer(Command.SAVE_AS, uri(root, 'src'));
      assert.deepEqual(recorder.shown, []);
      assert.deepEqual(fs.readdirSync(directory), []);

      recorder.saveTarget = path.join(directory, 'context.txt');
      await fromExplorer(Command.SAVE_AS, uri(root, 'src'));
      assert.deepEqual(fs.readdirSync(directory), ['context.txt']);
      assert.match(fs.readFileSync(recorder.saveTarget, 'utf8'), /alpha/);
      assert.deepEqual(recorder.clipboard, []);
      assert.deepEqual(
        recorder.message.actions.map((action) => action.title),
        ['Open', 'Reveal'],
      );
    });

    it('copies the changed files of the whole folder, wherever in it the command is called', async function () {
      if (!isRepository()) this.skip();
      await fromExplorer(Command.COPY_CHANGED, uri(root, 'README.md'));
      const document = recorder.document;
      assert.match(document, /println!\("changed"\)/);
      assert.match(document, /new\.rs/);
      assert.doesNotMatch(document, /# Project/);
      assert.doesNotMatch(document, /diff --git/);
      assert.match(recorder.message.text, /^Changes in project since the last commit copied: \d+ files · /);
    });

    it('adds the diff when the settings say so', async function () {
      if (!isRepository()) this.skip();
      await set(Setting.INCLUDE_DIFF, true, forFolder);
      await vscode.commands.executeCommand(Command.COPY_CHANGED);
      assert.match(recorder.document, /diff --git/);
    });

    it('asks since when, suggests the default branch, and copies nothing when the prompt is closed', async function () {
      if (!isRepository()) this.skip();
      await fromExplorer(Command.COPY_CHANGED_SINCE, uri(root, 'src'));
      // The repository has no remote and no main or master: the usual name is all there is to suggest.
      assert.deepEqual(recorder.suggested, ['main']);
      assert.deepEqual(recorder.clipboard, []);
      assert.deepEqual(recorder.shown, []);

      recorder.revision = 'trunk';
      await fromExplorer(Command.COPY_CHANGED_SINCE, uri(root, 'src'));
      assert.match(recorder.document, /println!\("changed"\)/);
      assert.match(recorder.message.text, /^Changes in project since trunk copied: /);
    });

    it('says that a revision names no commit', async function () {
      if (!isRepository()) this.skip();
      recorder.revision = 'no-such-branch';
      await vscode.commands.executeCommand(Command.COPY_CHANGED_SINCE);
      assert.deepEqual(recorder.clipboard, []);
      assert.equal(recorder.message.severity, 'error');
      assert.match(recorder.message.text, /^No such branch, tag or commit: /);
    });

    it('says what is wrong with a configured executable that is no cfc, and uses the bundled one again after', async () => {
      await set(Setting.CFC_PATH, process.execPath, forUser);
      await fromExplorer(Command.COPY, uri(root, 'README.md'));
      assert.deepEqual(recorder.clipboard, []);
      assert.equal(recorder.message.severity, 'error');
      assert.match(recorder.message.text, /^cfc cannot be run: Not a cfc the extension can use: /);
      assert.deepEqual(
        recorder.message.actions.map((action) => action.title),
        ['Open Settings'],
      );

      recorder.reset();
      await configuration().update(Setting.CFC_PATH, undefined, forUser);
      await fromExplorer(Command.COPY, uri(root, 'README.md'));
      assert.equal(recorder.clipboard.length, 1);
    });

    it('does not take the path of the executable from the settings of a workspace', () => {
      const inspected = configuration().inspect(Setting.CFC_PATH);
      assert.equal(inspected?.workspaceValue, undefined);
      assert.equal(inspected?.workspaceFolderValue, undefined);
      assert.equal(vscode.workspace.isTrusted, true);
    });
  });
});
