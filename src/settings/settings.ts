import { isFormat, type CfcFilters, type CfcFormat } from '../client/model/options';
import { parseSize, parseTokens } from '../context/textParsing';
import { Setting, type SettingName } from '../ids';

/** The settings of the extension, read and typed. This is the state alone; where it comes from is the editor's business. */
export interface CfcSettings {
  readonly format: CfcFormat;
  readonly includeTree: boolean;
  readonly respectGitignore: boolean;
  /** Patterns (gitignore syntax) every scan ignores. */
  readonly alwaysIgnore: readonly string[];
  /** The most tokens a document may have; `undefined` is no budget. A limit, not a default: it holds for every document. */
  readonly tokenBudget?: number;
  /** Whether a document of the changed files shows how they have changed, as a unified diff. */
  readonly includeDiff: boolean;
  /** The largest document that is copied to the clipboard, in bytes; `undefined` is the most the extension holds in memory. */
  readonly maxClipboardBytes?: number;
  /** The cfc executable to run; empty means the bundled one. */
  readonly cfcPath: string;
}

export const DEFAULT_MAX_CLIPBOARD_BYTES = 8 * 1024 * 1024;

/** Gives the settings that hold for a file or folder (`undefined`: for the window). */
export interface SettingsSource {
  read(resource?: string): CfcSettings;
}

/**
 * Types what a configuration holds. A value of another type than the manifest declares (a
 * settings file is written by hand) is read as the default, never passed on.
 *
 * @param get the value of a setting, by its name below the section of the extension
 */
export function settingsFrom(get: (name: SettingName) => unknown): CfcSettings {
  const text = (name: SettingName): string => {
    const value = get(name);
    return typeof value === 'string' ? value.trim() : '';
  };
  const flag = (name: SettingName, fallback: boolean): boolean => {
    const value = get(name);
    return typeof value === 'boolean' ? value : fallback;
  };
  const format = get(Setting.FORMAT);
  const alwaysIgnore = get(Setting.ALWAYS_IGNORE);
  const budget = parseTokens(text(Setting.TOKEN_BUDGET));
  const clipboard = get(Setting.MAX_CLIPBOARD_SIZE);
  return {
    format: isFormat(format) ? format : 'plain',
    includeTree: flag(Setting.INCLUDE_TREE, true),
    respectGitignore: flag(Setting.RESPECT_GITIGNORE, true),
    alwaysIgnore: Array.isArray(alwaysIgnore)
      ? alwaysIgnore.flatMap((pattern) =>
          typeof pattern === 'string' && pattern.trim() !== '' ? [pattern.trim()] : [],
        )
      : [],
    tokenBudget: budget !== undefined && budget > 0 ? budget : undefined,
    includeDiff: flag(Setting.INCLUDE_DIFF, false),
    maxClipboardBytes: maxClipboardBytes(clipboard),
    cfcPath: text(Setting.CFC_PATH),
  };
}

/** Empty (or zero) is no limit of the setting's; what cannot be read is the default, not no limit. */
function maxClipboardBytes(value: unknown): number | undefined {
  if (typeof value !== 'string') return DEFAULT_MAX_CLIPBOARD_BYTES;
  if (value.trim() === '') return undefined;
  const bytes = parseSize(value);
  if (bytes === undefined) return DEFAULT_MAX_CLIPBOARD_BYTES;
  return bytes > 0 ? bytes : undefined;
}

/** The filters a run has: no filter of its own, the layout of the settings. */
export function filtersOf(settings: CfcSettings): CfcFilters {
  return {
    format: settings.format,
    ignorePatterns: [],
    respectIgnoreFiles: settings.respectGitignore,
    includeTree: settings.includeTree,
  };
}
