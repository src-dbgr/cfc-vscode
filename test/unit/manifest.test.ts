import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FORMATS } from '../../src/client/model/options';
import { Command, COMMANDS_THAT_RUN_GIT, EXTENSION_ID, Setting, settingId } from '../../src/ids';
import { settingsFrom } from '../../src/settings/settings';
import { REPOSITORY_ROOT } from './helpers';

interface Manifest {
  name: string;
  publisher: string;
  version: string;
  license: string;
  main: string;
  icon: string;
  files: string[];
  engines: { vscode: string };
  activationEvents: string[];
  extensionKind: string[];
  devDependencies: Record<string, string>;
  dependencies?: Record<string, string>;
  capabilities: {
    untrustedWorkspaces: { supported: string; description: string; restrictedConfigurations: string[] };
  };
  contributes: {
    commands: { command: string; title: string; category: string; enablement?: string }[];
    menus: Record<string, { command: string; group?: string; when?: string }[]>;
    configuration: {
      title: string;
      properties: Record<
        string,
        {
          type: string;
          default: unknown;
          scope: string;
          enum?: string[];
          markdownDescription: string;
          pattern?: string;
        }
      >;
    };
  };
}

const read = (name: string) => fs.readFileSync(path.join(REPOSITORY_ROOT, name), 'utf8');
const manifest = JSON.parse(read('package.json')) as Manifest;
const nls = JSON.parse(read('package.nls.json')) as Record<string, string>;
const { properties } = manifest.contributes.configuration;

describe('the manifest', () => {
  it('is the extension the code says it is', () => {
    expect(`${manifest.publisher}.${manifest.name}`).toBe(EXTENSION_ID);
    expect(manifest.version).toBe('0.1.0');
    expect(manifest.license).toBe('MIT');
    expect(fs.existsSync(path.join(REPOSITORY_ROOT, manifest.icon))).toBe(true);
  });

  it('contributes exactly the commands the code registers', () => {
    expect(manifest.contributes.commands.map((command) => command.command).sort()).toEqual(
      Object.values(Command).sort(),
    );
  });

  it('offers every command in the context menu of the Explorer, on files and folders alike', () => {
    const menu = manifest.contributes.menus['explorer/context'] ?? [];
    expect(menu.map((item) => item.command)).toEqual([
      Command.COPY,
      Command.SAVE_AS,
      Command.COPY_CHANGED,
      Command.COPY_CHANGED_SINCE,
    ]);
    // No condition on the kind of resource: a file, a folder, and several of them.
    expect(menu.every((item) => item.when === undefined)).toBe(true);
  });

  it('is activated by its commands and by nothing else', () => {
    // VS Code activates an extension for the commands it contributes; nothing here starts it earlier.
    expect(manifest.activationEvents).toEqual([]);
    expect(read('package.json')).not.toContain('onStartupFinished');
  });

  it('has no dependency at run time: the bundle is the extension', () => {
    expect(manifest.dependencies).toBeUndefined();
    expect(manifest.main).toBe('./dist/extension.js');
  });

  it('pins every tool of the build to one version', () => {
    for (const [name, version] of Object.entries(manifest.devDependencies))
      expect(version, name).toMatch(/^\d+\.\d+\.\d+$/);
    expect(fs.existsSync(path.join(REPOSITORY_ROOT, 'package-lock.json'))).toBe(true);
  });

  it('is compiled against the oldest VS Code it says it runs in', () => {
    expect(manifest.engines.vscode).toBe(`^${manifest.devDependencies['@types/vscode']}`);
  });

  it('packages the bundle, the cfc and the texts, and nothing of the sources', () => {
    expect(manifest.files.sort()).toEqual([
      'CHANGELOG.md',
      'LICENSE',
      'README.md',
      'bin/**',
      'dist/extension.js',
      'images/icon.png',
      'package.nls.json',
    ]);
  });
});

describe('workspace trust', () => {
  const { untrustedWorkspaces } = manifest.capabilities;

  it('is limited: the extension works in a workspace that is not trusted, without what runs git', () => {
    expect(untrustedWorkspaces.supported).toBe('limited');
    for (const command of manifest.contributes.commands) {
      expect(command.enablement, command.command).toBe(
        COMMANDS_THAT_RUN_GIT.includes(command.command) ? 'isWorkspaceTrusted' : undefined,
      );
    }
    expect(COMMANDS_THAT_RUN_GIT).toHaveLength(2);
  });

  it('does not let a workspace that is not trusted say what is ignored', () => {
    expect(untrustedWorkspaces.restrictedConfigurations.sort()).toEqual(
      [settingId(Setting.ALWAYS_IGNORE), settingId(Setting.RESPECT_GITIGNORE)].sort(),
    );
  });

  it('never lets a workspace name the executable', () => {
    expect(properties[settingId(Setting.CFC_PATH)]?.scope).toBe('machine');
  });
});

describe('the settings of the manifest', () => {
  it('are exactly those the code reads', () => {
    expect(Object.keys(properties).sort()).toEqual(Object.values(Setting).map(settingId).sort());
  });

  it('have a scope: of a file or folder where a workspace folder may differ, of the window else', () => {
    const scopes: Record<string, string> = {};
    for (const [name, property] of Object.entries(properties))
      scopes[name.slice(name.indexOf('.') + 1)] = property.scope;
    expect(scopes).toEqual({
      format: 'resource',
      includeTree: 'resource',
      respectGitignore: 'resource',
      alwaysIgnore: 'resource',
      tokenBudget: 'resource',
      includeDiff: 'resource',
      maxClipboardSize: 'window',
      cfcPath: 'machine',
    });
  });

  it('have the defaults the code has', () => {
    const fromManifest = settingsFrom((name) => properties[settingId(name)]?.default);
    expect(fromManifest).toEqual(settingsFrom(() => undefined));
  });

  it('offer the formats of cfc', () => {
    expect(properties[settingId(Setting.FORMAT)]?.enum).toEqual(Object.keys(FORMATS));
  });

  it('take what the code can read, by their patterns', () => {
    const budget = new RegExp(properties[settingId(Setting.TOKEN_BUDGET)]!.pattern!);
    const clipboard = new RegExp(properties[settingId(Setting.MAX_CLIPBOARD_SIZE)]!.pattern!);
    for (const text of ['', '100k', '1M', ' 99500 ']) expect(budget.test(text), text).toBe(true);
    for (const text of ['1.5k', '100kb', '-1', 'k']) expect(budget.test(text), text).toBe(false);
    for (const text of ['', '8M', '512K', '1G', '8 MiB', '1048576'])
      expect(clipboard.test(text), text).toBe(true);
    for (const text of ['8T', '1.5M', 'M']) expect(clipboard.test(text), text).toBe(false);
  });
});

describe('the texts of the manifest', () => {
  it('are all there, and all used', () => {
    const used = [...read('package.json').matchAll(/"%([^%"]+)%"/g)].map((match) => match[1]!);
    expect(used.length).toBeGreaterThan(20);
    for (const key of used) expect(nls[key], key).toEqual(expect.any(String));
    expect(Object.keys(nls).sort()).toEqual([...new Set(used)].sort());
  });

  it('name the commands as the JetBrains plugin does', () => {
    expect([
      nls['command.copy.title'],
      nls['command.saveAs.title'],
      nls['command.copyChanged.title'],
      nls['command.copyChangedSince.title'],
    ]).toEqual([
      'Copy as LLM Context',
      'Save LLM Context As…',
      'Copy Changed Files as LLM Context',
      'Copy Changes Since… as LLM Context',
    ]);
  });
});
