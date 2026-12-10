import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_DOCUMENT_BYTES } from '../../src/client/exec/executor';
import {
  CHANGES_AND_BUDGET_VERSION,
  KEEP_TO_PROJECT_VERSION,
  MINIMUM_VERSION,
  USER_IGNORE_RULES_VERSION,
} from '../../src/client/model/capabilities';
import { FORMATS } from '../../src/client/model/options';
import { parseSize } from '../../src/context/textParsing';
import { Command, COMMANDS_THAT_RUN_GIT, EXTENSION_ID, Setting, settingId } from '../../src/ids';
import * as Presentation from '../../src/presentation/presentation';
import { DEFAULT_MAX_CLIPBOARD_BYTES, settingsFrom } from '../../src/settings/settings';
import { REPOSITORY_ROOT } from './helpers';

interface Manifest {
  name: string;
  publisher: string;
  version: string;
  license: string;
  main: string;
  icon: string;
  files?: string[];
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
    expect(manifest.version).toBe('0.1.1');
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
    // No condition on the kind of resource (a file, a folder, several of them), only on where it is: on a
    // file system cfc can read, that of this machine or of the machine the window is connected to.
    for (const item of menu)
      expect(item.when).toBe('resourceScheme == file || resourceScheme == vscode-remote');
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
    const patterns = read('.vscodeignore')
      .split('\n')
      .filter((line) => line.trim() !== '' && !line.startsWith('#'));
    // Everything is left out, and then what a package holds is named.
    expect(patterns).toEqual([
      '**',
      '!dist/extension.js',
      '!bin/**',
      '!images/icon.png',
      '!package.nls.json',
      '!README.md',
      '!CHANGELOG.md',
      '!LICENSE',
    ]);
    expect(manifest.files).toBeUndefined();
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

describe('the numbers the texts name', () => {
  const readme = read('README.md');
  const text = (key: string) => nls[key] ?? '';

  it('are the oldest cfc, the cfc of the changed files and the budget, and the cfc that keeps to its project', () => {
    expect(text('configuration.cfcPath.description')).toContain(`(${MINIMUM_VERSION} or newer)`);
    expect(text('configuration.tokenBudget.description')).toContain(
      `Needs cfc ${CHANGES_AND_BUDGET_VERSION} or newer.`,
    );
    expect(readme).toContain(`Any \`cfc\` from ${MINIMUM_VERSION} on works.`);
    expect(readme).toContain(`With a \`cfc\` older than ${CHANGES_AND_BUDGET_VERSION} `);
    expect(readme).toContain(`(\`cfc --keep-to-project\`, with cfc ${KEEP_TO_PROJECT_VERSION} or newer)`);
    expect(readme).toContain(
      `older than ${KEEP_TO_PROJECT_VERSION} is not run in a workspace that is not trusted`,
    );
    expect(readme).toContain(`that is older than ${KEEP_TO_PROJECT_VERSION} is not run there`);
    expect(text('capabilities.untrustedWorkspaces.description')).toContain(
      `With a cfc older than ${KEEP_TO_PROJECT_VERSION} they are refused there`,
    );
    expect(readme).toContain(`with cfc ${USER_IGNORE_RULES_VERSION} or newer (the bundled one)`);
    expect(text('capabilities.untrustedWorkspaces.description')).toContain(
      `with cfc ${USER_IGNORE_RULES_VERSION} or newer (the bundled one)`,
    );
    // No other version of cfc is named: the one that is bundled is in cfc-binaries.json alone.
    const named = new Set(
      [...(readme + JSON.stringify(nls)).matchAll(/\b0\.\d+\.\d+\b/g)].map((match) => match[0]),
    );
    expect([...named].sort()).toEqual(
      [
        MINIMUM_VERSION,
        CHANGES_AND_BUDGET_VERSION,
        KEEP_TO_PROJECT_VERSION,
        USER_IGNORE_RULES_VERSION,
      ].sort(),
    );
  });

  it('are the limits of the clipboard', () => {
    const most = Presentation.size(MAX_DOCUMENT_BYTES);
    const usual = Presentation.size(DEFAULT_MAX_CLIPBOARD_BYTES);
    expect(text('configuration.maxClipboardSize.description')).toContain(`(${most})`);
    expect(readme).toContain(`(${usual} by default, and never more than ${most}`);
    expect(readme).toContain(`empty for ${most}.`);
    expect(properties[settingId(Setting.MAX_CLIPBOARD_SIZE)]?.default).toBe('8M');
    expect(parseSize('8M')).toBe(DEFAULT_MAX_CLIPBOARD_BYTES);
  });

  it('are the oldest VS Code, and the platforms a package is built for', () => {
    const [, major, minor] = /^\^(\d+)\.(\d+)\./.exec(manifest.engines.vscode) ?? [];
    expect(readme).toContain(`VS Code ${major}.${minor} or newer`);
    const pins = JSON.parse(read('cfc-binaries.json')) as { targets: Record<string, { rustTarget: string }> };
    for (const [target, pinned] of Object.entries(pins.targets)) {
      expect(readme, target).toContain(`| \`${target}\``);
      expect(readme, target).toContain(`\`${pinned.rustTarget}\``);
    }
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
