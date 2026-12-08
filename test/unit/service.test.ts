import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { VerifiedBinary } from '../../src/client/binary/verifier';
import { REQUIRED_FEATURES } from '../../src/client/model/capabilities';
import {
  CancelledError,
  CfcBinaryError,
  CfcFailedError,
  CfcProtocolError,
} from '../../src/client/model/errors';
import type { ConcatResult } from '../../src/client/model/results';
import { NothingToEmbedError, type ContextRequest } from '../../src/context/generator';
import { ContextScopes, gitRepository } from '../../src/context/scope';
import { Setting, type SettingName } from '../../src/ids';
import { CfcNotifier } from '../../src/notification/notifier';
import type { MessageAction, Severity, UserPrompts } from '../../src/notification/ports';
import { LlmContextService } from '../../src/services/llmContextService';
import { ContextRequestResolver } from '../../src/services/requestResolver';
import { settingsFrom } from '../../src/settings/settings';
import { temporaryDirectory, write } from './helpers';

interface Shown {
  severity: Severity;
  text: string;
  actions: readonly MessageAction[];
}

const result = (more: Partial<ConcatResult> = {}): ConcatResult => ({
  root: '/work/project',
  format: 'plain',
  bytes: 2048,
  tokens: { encoding: 'cl100k_base', count: 512 },
  embeddedCount: 3,
  skippedCount: 0,
  files: [],
  warnings: [],
  document: 'the document',
  overBudgetCount: 0,
  deletedCount: 0,
  ...more,
});

/** The service with everything around it replaced by something that records. */
function setup(
  options: {
    features?: readonly string[];
    version?: string;
    settings?: Partial<Record<SettingName, unknown>>;
    trusted?: boolean;
    render?: (
      request: ContextRequest,
      maxOutputBytes: number | undefined,
      signal?: AbortSignal,
    ) => Promise<ConcatResult>;
    estimate?: () => Promise<number | undefined>;
    binary?: () => Promise<VerifiedBinary>;
    known?: boolean;
  } = {},
) {
  const project = path.join(temporaryDirectory(), 'project');
  write(project, { 'src/main.rs': 'fn main() {}\n', 'README.md': '# Project\n' });
  const other = path.join(temporaryDirectory(), 'other');
  write(other, { 'lib.rs': '' });

  const binary: VerifiedBinary = {
    path: '/opt/cfc',
    version: {
      schemaVersion: 1,
      version: options.version ?? '0.8.0',
      commands: [],
      formats: [],
      tokenEncodings: [],
      features: options.features ?? [...REQUIRED_FEATURES, 'changed', 'token_budget'],
    },
  };
  const shown: Shown[] = [];
  const clipboard: string[] = [];
  const rendered: { request: ContextRequest; maxOutputBytes: number | undefined }[] = [];
  const saved: { request: ContextRequest; file: string }[] = [];
  const titles: string[] = [];
  const opened: (SettingName | undefined)[] = [];
  let saveTarget: string | undefined;
  const controller = new AbortController();

  const prompts: UserPrompts = {
    openSettings: (setting) => opened.push(setting),
    chooseSaveFile: () => Promise.resolve(saveTarget),
    openFile: () => undefined,
    revealFile: () => undefined,
    manageWorkspaceTrust: () => undefined,
  };
  const service = new LlmContextService({
    client: {
      binary: options.binary ?? (() => Promise.resolve(binary)),
      knownBinary: () => (options.known === false ? undefined : binary),
    },
    generator: {
      render: (request, maxOutputBytes, run) => {
        rendered.push({ request, maxOutputBytes });
        return options.render
          ? options.render(request, maxOutputBytes, run?.signal)
          : Promise.resolve(result());
      },
      save: (request, file) => {
        saved.push({ request, file });
        return Promise.resolve(result({ document: undefined, output: file }));
      },
      estimate: options.estimate ?? (() => Promise.resolve(undefined)),
    },
    resolver: new ContextRequestResolver(
      new ContextScopes(gitRepository, path.join(temporaryDirectory(), 'home')),
    ),
    settings: { read: () => settingsFrom((name) => options.settings?.[name]) },
    workspace: { folders: () => [project, other], isTrusted: () => options.trusted ?? true },
    progress: {
      run: (title, task) => {
        titles.push(title);
        return task(controller.signal, { report: () => undefined });
      },
    },
    clipboard: { write: (text) => Promise.resolve(void clipboard.push(text)) },
    notifier: new CfcNotifier(
      { show: (severity, text, actions = []) => shown.push({ severity, text, actions }) },
      prompts,
    ),
  });
  const file = (...names: string[]) => ({ path: path.join(project, ...names), isDirectory: false });
  const folder = (...names: string[]) => ({ path: path.join(project, ...names), isDirectory: true });
  return {
    service,
    project,
    other,
    shown,
    clipboard,
    rendered,
    saved,
    titles,
    opened,
    controller,
    file,
    folder,
    saveTo: (target: string) => (saveTarget = target),
  };
}

describe('copying a selection', () => {
  it('puts the document on the clipboard and says files, size and tokens', async () => {
    const { service, shown, clipboard, rendered, project, file, folder, titles } = setup();
    await service.copyToClipboard({ items: [file('README.md'), folder('src')] });
    expect(clipboard).toEqual(['the document']);
    expect(shown).toEqual([
      {
        severity: 'info',
        text: 'LLM context copied: 3 files · 2 KiB · 512 tokens (cl100k_base).',
        actions: [],
      },
    ]);
    expect(titles).toEqual(['Generating LLM context']);
    expect(rendered[0]).toEqual({
      maxOutputBytes: 8 * 1024 * 1024,
      request: {
        scope: { kind: 'selection', root: project, files: ['README.md'], directories: ['src'] },
        filters: { format: 'plain', ignorePatterns: [], respectIgnoreFiles: true, includeTree: true },
        alwaysIgnore: [],
        changed: undefined,
        tokenBudget: undefined,
        keepToProject: undefined,
      },
    });
  });

  it('runs with the settings: format, tree, ignore files, always ignore, budget, clipboard limit', async () => {
    const { service, rendered, file } = setup({
      settings: {
        [Setting.FORMAT]: 'xml',
        [Setting.INCLUDE_TREE]: false,
        [Setting.RESPECT_GITIGNORE]: false,
        [Setting.ALWAYS_IGNORE]: ['*.snap'],
        [Setting.TOKEN_BUDGET]: '100k',
        [Setting.MAX_CLIPBOARD_SIZE]: '1M',
      },
    });
    await service.copyToClipboard({ items: [file('README.md')] });
    expect(rendered[0]).toMatchObject({
      maxOutputBytes: 1024 * 1024,
      request: {
        filters: { format: 'xml', respectIgnoreFiles: false, includeTree: false },
        alwaysIgnore: ['*.snap'],
        tokenBudget: 100_000,
      },
    });
  });

  it('leaves the clipboard as it is when there is no file to embed, and says so', async () => {
    const { service, shown, clipboard, folder } = setup({
      render: () =>
        Promise.reject(
          new NothingToEmbedError({ emptyDirectories: ['project/target'], ignoreFilesAbove: [] }),
        ),
    });
    await service.copyToClipboard({ items: [folder('src')] });
    expect(clipboard).toEqual([]);
    expect(shown).toEqual([
      {
        severity: 'warning',
        text: 'No file to embed: project/target is ignored. Nothing was copied or written.',
        actions: [],
      },
    ]);
  });

  it('leaves the clipboard as it is when nothing is selected', async () => {
    const { service, shown, clipboard, rendered } = setup();
    await service.copyToClipboard({ items: [] });
    expect(clipboard).toEqual([]);
    expect(rendered).toEqual([]);
    expect(shown[0]?.text).toMatch(/^Nothing selected/);
  });

  it('refuses a selection across two workspace folders and names them', async () => {
    const { service, shown, clipboard, rendered, project, other, file } = setup();
    await service.copyToClipboard({
      items: [file('README.md'), { path: path.join(other, 'lib.rs'), isDirectory: false }],
    });
    expect(clipboard).toEqual([]);
    expect(rendered).toEqual([]);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({ severity: 'warning' });
    expect(shown[0]?.text).toMatch(/^The selection spans several roots: /);
    for (const root of [project, other]) expect(shown[0]?.text).toContain(path.basename(root));
  });

  it('offers to save a document that is too large for the clipboard, with its size and the limit', async () => {
    const tooLarge = new CfcFailedError(
      { kind: 'output_too_large', wireKind: 'output_too_large', message: 'm', limit: 8 * 1024 * 1024 },
      3,
    );
    const context = setup({
      render: () => Promise.reject(tooLarge),
      estimate: () => Promise.resolve(20 * 1024 * 1024),
    });
    const { service, shown, clipboard, saved, opened, file } = context;
    await service.copyToClipboard({ items: [file('README.md')] });

    expect(clipboard).toEqual([]);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({
      severity: 'warning',
      text: 'Too large for the clipboard: about 20 MiB; the limit is 8 MiB.',
    });
    expect(shown[0]?.actions.map((action) => action.title)).toEqual(['Save instead…', 'Open Settings']);

    const target = path.join(temporaryDirectory(), 'context.txt');
    context.saveTo(target);
    await shown[0]?.actions[0]?.run();
    expect(saved).toMatchObject([{ file: target, request: { scope: { files: ['README.md'] } } }]);
    expect(shown[1]?.text).toMatch(/^LLM context saved to context\.txt: 3 files/);
    expect(shown[1]?.actions.map((action) => action.title)).toEqual(['Open', 'Reveal']);

    await shown[0]?.actions[1]?.run();
    expect(opened).toEqual([Setting.MAX_CLIPBOARD_SIZE]);
  });

  it('says only the limit where the size could not be estimated', async () => {
    const tooLarge = new CfcFailedError(
      { kind: 'output_too_large', wireKind: 'output_too_large', message: 'm', limit: 1024 },
      3,
    );
    const { service, shown, file } = setup({ render: () => Promise.reject(tooLarge) });
    await service.copyToClipboard({ items: [file('README.md')] });
    expect(shown[0]?.text).toBe('Too large for the clipboard: more than the limit of 1 KiB.');
  });

  it('says nothing after a cancellation, and copies nothing', async () => {
    const { service, shown, clipboard, file } = setup({ render: () => Promise.reject(new CancelledError()) });
    await service.copyToClipboard({ items: [file('README.md')] });
    expect(clipboard).toEqual([]);
    expect(shown).toEqual([]);
  });

  it('tells a failure of cfc, and offers the settings where they can mend it', async () => {
    const tooOld = new CfcBinaryError({
      kind: 'too_old',
      path: '/opt/cfc',
      version: '0.6.0',
      minimum: '0.7.0',
      missing: ['tree_selection'],
    });
    const { service, shown, clipboard, opened, file } = setup({ binary: () => Promise.reject(tooOld) });
    await service.copyToClipboard({ items: [file('README.md')] });
    expect(clipboard).toEqual([]);
    expect(shown[0]).toMatchObject({ severity: 'error' });
    expect(shown[0]?.text).toContain(
      '/opt/cfc is cfc 0.6.0, which lacks tree_selection. The extension needs cfc 0.7.0 or newer',
    );
    await shown[0]?.actions[0]?.run();
    expect(opened).toEqual([Setting.CFC_PATH]);
  });

  it('refuses a second run while one is under way', async () => {
    let finish: ((value: ConcatResult) => void) | undefined;
    // The first run waits until the test lets it end; a later one ends at once.
    const { service, shown, clipboard, file } = setup({
      render: () => (finish ? Promise.resolve(result()) : new Promise((resolve) => (finish = resolve))),
    });
    const first = service.copyToClipboard({ items: [file('README.md')] });
    await expect.poll(() => typeof finish).toBe('function');
    await service.copyToClipboard({ items: [file('README.md')] });
    expect(shown.map((message) => message.text)).toEqual([
      'Already generating an LLM context. Wait for it, or cancel it at its progress notification.',
    ]);
    finish?.(result());
    await first;
    expect(clipboard).toEqual(['the document']);
    // The turn is free again.
    await service.copyToClipboard({ items: [file('README.md')] });
    expect(clipboard).toHaveLength(2);
  });
});

describe('a workspace that is not trusted', () => {
  const keeping = [...REQUIRED_FEATURES, 'changed', 'token_budget', 'keep_to_project'];

  const older = [...REQUIRED_FEATURES, 'changed', 'token_budget'];

  it.each([
    { trusted: false, features: keeping, keeps: true, name: 'not trusted, a cfc that can: asked to' },
    { trusted: true, features: keeping, keeps: undefined, name: 'trusted, a cfc that can: not asked to' },
    { trusted: true, features: older, keeps: undefined, name: 'trusted, a cfc that cannot: not told' },
  ])('has cfc keep to the project or not ($name), whether it copies or saves', async (each) => {
    const { service, rendered, saved, shown, file, folder } = setup(each);
    await service.copyToClipboard({ items: [file('README.md'), folder('src')] });
    expect(rendered).toHaveLength(1);
    expect(rendered[0]?.request.keepToProject).toBe(each.keeps);

    await service.saveToFile({ items: [folder('src')] }, path.join(temporaryDirectory(), 'context.txt'));
    expect(saved).toHaveLength(1);
    expect(saved[0]?.request.keepToProject).toBe(each.keeps);
    expect(shown.map((message) => message.severity)).toEqual(['info', 'info']);
  });

  it('does not run a cfc that cannot keep to the project: nothing is copied or written, and the user is told what to do', async () => {
    const { service, rendered, saved, clipboard, shown, opened, file, folder } = setup({
      trusted: false,
      features: older,
      version: '0.8.0',
      estimate: () => Promise.reject(new Error('no plan is made either')),
    });
    await service.copyToClipboard({ items: [file('README.md'), folder('src')] });
    await service.saveToFile({ items: [folder('src')] }, path.join(temporaryDirectory(), 'context.txt'));
    expect(rendered).toEqual([]);
    expect(saved).toEqual([]);
    expect(clipboard).toEqual([]);
    const text =
      'Not available in a workspace that is not trusted with this cfc: the cfc in use is 0.8.0, and it cannot keep to the project ' +
      '(it reads a link wherever it leads); that takes cfc 0.9.0 or newer. ' +
      'Clear the path to cfc in the settings to use the bundled one, or trust the workspace.';
    expect(shown.map((message) => [message.severity, message.text])).toEqual([
      ['warning', text],
      ['warning', text],
    ]);
    expect(shown[0]?.actions.map((action) => action.title)).toEqual([
      'Open Settings',
      'Manage Workspace Trust',
    ]);
    await shown[0]?.actions[0]?.run();
    expect(opened).toEqual([Setting.CFC_PATH]);
  });

  it('refuses such a cfc before it looks at the selection: also where nothing is selected', async () => {
    const { service, shown } = setup({ trusted: false, features: older });
    await service.copyToClipboard({ items: [] });
    expect(shown.map((message) => message.text)).toEqual([
      expect.stringMatching(/^Not available in a workspace that is not trusted with this cfc: /),
    ]);
  });
});

describe('a result without a document', () => {
  it('never reaches the clipboard, and is told as cfc answering unexpectedly', async () => {
    const { service, shown, clipboard, file } = setup({
      render: () => Promise.reject(new CfcProtocolError("The cfc output lacks the field 'document'")),
    });
    await service.copyToClipboard({ items: [file('README.md')] });
    expect(clipboard).toEqual([]);
    expect(shown[0]).toMatchObject({ severity: 'error' });
    expect(shown[0]?.text).toContain("cfc answered unexpectedly: The cfc output lacks the field 'document'");

    // And should a generator hand one out all the same: the clipboard is not given an empty text.
    const lax = setup({ render: () => Promise.resolve(result({ document: undefined })) });
    await lax.service.copyToClipboard({ items: [lax.file('README.md')] });
    expect(lax.clipboard).toEqual([]);
  });
});

describe('unloading the extension', () => {
  it('ends the run that is under way, like a cancellation', async () => {
    const context = setup({
      render: (_request, _limit, signal) =>
        new Promise((_resolve, reject) =>
          signal?.addEventListener('abort', () => reject(new CancelledError())),
        ),
    });
    const { service, shown, clipboard, file, rendered } = context;
    const run = service.copyToClipboard({ items: [file('README.md')] });
    // Until the run is under way, however long that takes.
    await expect.poll(() => rendered.length, { timeout: 15_000 }).toBe(1);
    service.dispose();
    await run;
    expect(clipboard).toEqual([]);
    expect(shown).toEqual([]);
  });
});

describe('a budget of tokens', () => {
  it('says how many files were left out, with the way to the setting', async () => {
    const { service, shown, opened, file } = setup({
      settings: { [Setting.TOKEN_BUDGET]: '1k' },
      render: () => Promise.resolve(result({ tokenBudget: 1000, overBudgetCount: 7, skippedCount: 7 })),
    });
    await service.copyToClipboard({ items: [file('README.md')] });
    expect(shown[0]?.text).toBe(
      'LLM context copied: 3 files · 2 KiB · 512 tokens (cl100k_base). 7 files left out to fit 1k tokens.',
    );
    await shown[0]?.actions[0]?.run();
    expect(opened).toEqual([Setting.TOKEN_BUDGET]);
  });

  it('is not asked of a cfc that keeps none, and the user is told that it was not applied', async () => {
    const { service, shown, rendered, clipboard, file } = setup({
      settings: { [Setting.TOKEN_BUDGET]: '1k' },
      features: REQUIRED_FEATURES,
      version: '0.7.0',
    });
    await service.copyToClipboard({ items: [file('README.md')] });
    expect(rendered[0]?.request.tokenBudget).toBeUndefined();
    expect(clipboard).toEqual(['the document']);
    expect(shown[0]).toMatchObject({ severity: 'warning' });
    expect(shown[0]?.text).toContain(
      'The token budget was not applied: cfc 0.7.0 keeps none, that takes cfc 0.8.0 or newer.',
    );
  });

  it('that no file fits is said as that', async () => {
    const { service, shown, file } = setup({
      render: () =>
        Promise.reject(
          new NothingToEmbedError({ emptyDirectories: [], ignoreFilesAbove: [], tokenBudget: 50 }),
        ),
    });
    await service.copyToClipboard({ items: [file('README.md')] });
    expect(shown[0]?.text).toBe('No file fits the token budget: not one file fits into 50 tokens.');
  });
});

describe('copying the changed files', () => {
  it('is a run of the whole root of the selection, and says of which root and since when', async () => {
    const { service, shown, rendered, project, file, titles } = setup({
      render: () =>
        Promise.resolve(
          result({
            root: '/work/project',
            deletedCount: 1,
            skippedCount: 1,
            files: [
              {
                displayPath: 'project/old.md',
                inDocument: false,
                skipped: { reason: 'deleted', wireReason: 'deleted' },
              },
            ],
          }),
        ),
    });
    await service.copyToClipboard({
      items: [file('src', 'main.rs')],
      changes: { since: 'main', diff: true },
    });
    expect(rendered[0]?.request).toMatchObject({
      scope: { kind: 'directory', root: project },
      changed: { since: 'main', diff: true },
    });
    expect(titles).toEqual(['Generating LLM context of the changed files']);
    expect(shown[0]?.text).toBe(
      'Changes in project since main copied: 3 files · 2 KiB · 512 tokens (cl100k_base). Deleted 1: old.md.',
    );
  });

  it('is refused in a workspace that is not trusted, before anything is asked of cfc', async () => {
    let asked = false;
    const { service, shown, rendered, clipboard, file } = setup({
      trusted: false,
      binary: () => {
        asked = true;
        return Promise.reject(new Error('not to be asked'));
      },
    });
    expect(service.changesAvailable()).toBe(false);
    await service.copyToClipboard({ items: [file('src', 'main.rs')], changes: { diff: false } });
    expect(asked).toBe(false);
    expect(rendered).toEqual([]);
    expect(clipboard).toEqual([]);
    expect(shown).toHaveLength(2);
    expect(shown[1]?.text).toMatch(/^Not available in a workspace that is not trusted/);
    expect(shown[1]?.actions.map((action) => action.title)).toEqual(['Manage Workspace Trust']);
  });

  it('still copies a selection in a workspace that is not trusted', async () => {
    const { service, clipboard, file } = setup({
      trusted: false,
      features: [...REQUIRED_FEATURES, 'changed', 'token_budget', 'keep_to_project'],
    });
    await service.copyToClipboard({ items: [file('README.md')] });
    expect(clipboard).toEqual(['the document']);
  });

  it('says that it needs a newer cfc, with the version in use and the way to the settings', async () => {
    const { service, shown, rendered, opened } = setup({
      features: REQUIRED_FEATURES,
      version: '0.7.0',
    });
    expect(service.changesAvailable()).toBe(false);
    expect(shown[0]).toMatchObject({ severity: 'warning' });
    expect(shown[0]?.text).toBe(
      'Changed files need a newer cfc: the cfc in use is 0.7.0, and telling them takes cfc 0.8.0 or newer. Clear the path to cfc in the settings to use the bundled one.',
    );
    await shown[0]?.actions[0]?.run();
    expect(opened).toEqual([Setting.CFC_PATH]);

    // A cfc that has not said yet what it can do is asked by the run, which then says the same.
    const fresh = setup({ features: REQUIRED_FEATURES, version: '0.7.0', known: false });
    expect(fresh.service.changesAvailable()).toBe(true);
    await fresh.service.copyToClipboard({ items: [fresh.file('README.md')], changes: { diff: false } });
    expect(fresh.rendered).toEqual([]);
    expect(fresh.shown[0]?.text).toBe(shown[0]?.text);
    expect(rendered).toEqual([]);
  });

  it('says that nothing has changed, and since when', async () => {
    const nothing = (changed: { since?: string; diff: boolean }) =>
      setup({
        render: () =>
          Promise.reject(new NothingToEmbedError({ emptyDirectories: [], ignoreFilesAbove: [], changed })),
      });
    const last = nothing({ diff: false });
    await last.service.copyToClipboard({ items: [last.file('README.md')], changes: { diff: false } });
    expect(last.shown[0]).toMatchObject({
      severity: 'info',
      text: 'No changed files: nothing here differs from the last commit.',
    });
    expect(last.clipboard).toEqual([]);

    const since = nothing({ since: 'origin/main', diff: false });
    await since.service.copyToClipboard({
      items: [since.file('README.md')],
      changes: { since: 'origin/main', diff: false },
    });
    expect(since.shown[0]?.text).toBe('No changed files: nothing here has changed since origin/main.');
  });
});

describe('saving', () => {
  it('writes the document to the file and offers to open it', async () => {
    const { service, shown, saved, clipboard, file, titles } = setup();
    const target = path.join(temporaryDirectory(), 'my context.md');
    await service.saveToFile({ items: [file('README.md')] }, target);
    expect(saved).toMatchObject([{ file: target }]);
    expect(clipboard).toEqual([]);
    expect(titles).toEqual(['Saving LLM context to my context.md']);
    expect(shown[0]?.text).toBe(
      'LLM context saved to my context.md: 3 files · 2 KiB · 512 tokens (cl100k_base).',
    );
  });
});
