import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { Command } from '../../src/ids';
import { folderUri, fromExplorer, record, uri, type Recorder } from './support';

describe('the extension in a workspace of two folders', () => {
  let recorder: Recorder;
  let frontend: vscode.Uri;
  let backend: vscode.Uri;

  before(async () => {
    recorder = await record();
    frontend = folderUri(0);
    backend = folderUri(1);
  });

  beforeEach(() => recorder.reset());

  it('refuses a selection across both folders, names them, and leaves the clipboard as it is', async () => {
    await fromExplorer(Command.COPY, uri(frontend, 'src', 'app.ts'), uri(backend, 'src', 'main.rs'));
    assert.deepEqual(recorder.clipboard, []);
    assert.equal(recorder.message.severity, 'warning');
    assert.match(recorder.message.text, /^The selection spans several roots: /);
    assert.ok(recorder.message.text.includes(path.basename(frontend.fsPath)));
    assert.ok(recorder.message.text.includes(path.basename(backend.fsPath)));
  });

  it('writes no file for such a selection', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cfc-vscode-save-'));
    recorder.saveTarget = path.join(directory, 'context.txt');
    await fromExplorer(Command.SAVE_AS, uri(frontend, 'README.md'), uri(backend, 'src'));
    assert.deepEqual(fs.readdirSync(directory), []);
    assert.match(recorder.message.text, /^The selection spans several roots: /);
  });

  it('tells the changed files of one root, not of two', async () => {
    await fromExplorer(Command.COPY_CHANGED, uri(frontend, 'README.md'), uri(backend, 'src'));
    assert.deepEqual(recorder.clipboard, []);
    assert.match(recorder.message.text, /^The selection spans several roots: /);
  });

  it('copies a selection of one folder, with that folder as the root', async () => {
    await fromExplorer(Command.COPY, uri(frontend, 'src'), uri(frontend, 'README.md'));
    const document = recorder.document;
    assert.match(document, /export const app = 1;/);
    assert.match(document, /frontend.src.app\.ts/);
    assert.doesNotMatch(document, /fn main/);
    assert.match(recorder.message.text, /^LLM context copied: 2 files /);
  });

  it('runs with the settings of the folder the selection is in', async () => {
    await fromExplorer(Command.COPY, uri(backend, 'src'));
    assert.match(recorder.document, /<file path="backend.src.main\.rs">|<file[^>]*main\.rs/);

    recorder.reset();
    await fromExplorer(Command.COPY, uri(frontend, 'src'));
    assert.doesNotMatch(recorder.document, /<file/);
  });
});
