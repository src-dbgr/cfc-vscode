/**
 * The identifiers the extension shares with its manifest (`package.json`): commands and settings.
 * A test holds the two to each other, so that neither names what the other does not have.
 */
export const EXTENSION_ID = 'src-dbgr.cfc-llm-context';

export const Command = {
  COPY: 'cfcLlmContext.copy',
  SAVE_AS: 'cfcLlmContext.saveAs',
  COPY_CHANGED: 'cfcLlmContext.copyChanged',
  COPY_CHANGED_SINCE: 'cfcLlmContext.copyChangedSince',
} as const;

/** The commands that have cfc start git, and are therefore off in a workspace that is not trusted. */
export const COMMANDS_THAT_RUN_GIT: readonly string[] = [Command.COPY_CHANGED, Command.COPY_CHANGED_SINCE];

export const SETTINGS_SECTION = 'cfcLlmContext';

/** The settings, by their names below {@link SETTINGS_SECTION}. */
export const Setting = {
  FORMAT: 'format',
  INCLUDE_TREE: 'includeTree',
  RESPECT_GITIGNORE: 'respectGitignore',
  ALWAYS_IGNORE: 'alwaysIgnore',
  TOKEN_BUDGET: 'tokenBudget',
  INCLUDE_DIFF: 'includeDiff',
  MAX_CLIPBOARD_SIZE: 'maxClipboardSize',
  CFC_PATH: 'cfcPath',
} as const;

export type SettingName = (typeof Setting)[keyof typeof Setting];

export function settingId(name: SettingName): string {
  return `${SETTINGS_SECTION}.${name}`;
}
