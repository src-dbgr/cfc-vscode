import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as vscode from 'vscode';
import { Command, COMMANDS_THAT_RUN_GIT, SETTINGS_SECTION, Setting } from '../../src/ids';
import { folderUri, fromExplorer, record, uri, type Recorder } from './support';

describe('the extension in a workspace that is not trusted', () => {
  let recorder: Recorder;
  let root: vscode.Uri;

  before(async () => {
    recorder = await record();
    root = folderUri();
  });

  beforeEach(() => recorder.reset());

  it('runs: the workspace is in Restricted Mode, and the extension is loaded all the same', () => {
    assert.equal(vscode.workspace.isTrusted, false);
  });

  it('copies a selection', async () => {
    await fromExplorer(Command.COPY, uri(root, 'src'));
    assert.match(recorder.document, /fn main\(\) \{\}/);
    assert.match(recorder.message.text, /^LLM context copied: 1 file /);
  });

  it('does not let the workspace switch off the ignore files or hide a file', async () => {
    const configuration = vscode.workspace.getConfiguration(SETTINGS_SECTION, root);
    assert.equal(configuration.get(Setting.RESPECT_GITIGNORE), true);
    assert.deepEqual(configuration.get(Setting.ALWAYS_IGNORE), []);
    // What is not restricted is taken from the workspace as ever.
    assert.equal(configuration.get(Setting.FORMAT), 'markdown');

    await fromExplorer(Command.COPY, root);
    assert.match(recorder.document, /# Project/);
    assert.match(recorder.document, /```/);
    assert.doesNotMatch(recorder.document, /not-for-a-document/);
  });

  it('reads no link that leads out of the workspace, and says that it was left aside', async function () {
    const link = uri(root, 'linked', 'notes.txt').fsPath;
    if (!fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) this.skip();
    // The link is there, and leads to a file: a run that does not keep to its project would embed it.
    assert.match(fs.readFileSync(link, 'utf8'), /not-of-the-project/);

    await fromExplorer(Command.COPY, uri(root, 'linked'));
    assert.match(recorder.document, /of the project/);
    assert.doesNotMatch(recorder.document, /not-of-the-project/);
    assert.match(recorder.message.text, /^LLM context copied: 1 file /);
    assert.match(recorder.message.text, /Skipped 1: notes\.txt \(link out of the project\)\./);

    // Selected by name, the link fails the run, and nothing reaches the clipboard.
    recorder.reset();
    await fromExplorer(Command.COPY, uri(root, 'linked', 'notes.txt'));
    assert.deepEqual(recorder.clipboard, []);
    assert.match(recorder.message.text, /^The selection cannot be embedded: Outside the project: /);
  });

  it('does not save a document through a link that leads out of the workspace, and says that it was not written', async function () {
    const link = uri(root, 'out', 'context.txt').fsPath;
    if (!fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) this.skip();

    recorder.saveTarget = link;
    await fromExplorer(Command.SAVE_AS, uri(root, 'src'));
    assert.match(
      recorder.message.text,
      /^The document was not written: The output file leads out of the project/,
    );
    // Nothing was written where the link leads, and the link is as it was.
    assert.equal(fs.existsSync(link), false);
    assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
  });

  for (const command of COMMANDS_THAT_RUN_GIT) {
    it(`does not tell the changed files (${command}): nothing is copied, nothing is asked`, async () => {
      recorder.revision = 'main';
      try {
        await fromExplorer(command, uri(root, 'README.md'));
      } catch {
        // VS Code may refuse a command that is disabled; if it does not, the extension does.
      }
      assert.deepEqual(recorder.clipboard, []);
      assert.deepEqual(recorder.suggested, []);
      for (const shown of recorder.shown)
        assert.match(shown.text, /^Not available in a workspace that is not trusted/);
    });
  }
});
