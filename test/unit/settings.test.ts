import { describe, expect, it } from 'vitest';
import { Setting, type SettingName } from '../../src/ids';
import { DEFAULT_MAX_CLIPBOARD_BYTES, filtersOf, settingsFrom } from '../../src/settings/settings';

const read = (values: Partial<Record<SettingName, unknown>>) => settingsFrom((name) => values[name]);

describe('the settings', () => {
  it('have defaults where nothing is set', () => {
    expect(read({})).toEqual({
      format: 'plain',
      includeTree: true,
      respectGitignore: true,
      alwaysIgnore: [],
      tokenBudget: undefined,
      includeDiff: false,
      maxClipboardBytes: DEFAULT_MAX_CLIPBOARD_BYTES,
      cfcPath: '',
    });
  });

  it('are read as they are typed', () => {
    expect(
      read({
        [Setting.FORMAT]: 'markdown',
        [Setting.INCLUDE_TREE]: false,
        [Setting.RESPECT_GITIGNORE]: false,
        [Setting.ALWAYS_IGNORE]: [' *.snap ', '', 'fixtures/'],
        [Setting.TOKEN_BUDGET]: ' 100k ',
        [Setting.INCLUDE_DIFF]: true,
        [Setting.MAX_CLIPBOARD_SIZE]: '512K',
        [Setting.CFC_PATH]: ' /opt/cfc ',
      }),
    ).toEqual({
      format: 'markdown',
      includeTree: false,
      respectGitignore: false,
      alwaysIgnore: ['*.snap', 'fixtures/'],
      tokenBudget: 100_000,
      includeDiff: true,
      maxClipboardBytes: 512 * 1024,
      cfcPath: '/opt/cfc',
    });
  });

  it('take an empty clipboard limit for none of their own, and one that cannot be read for the default', () => {
    expect(read({ [Setting.MAX_CLIPBOARD_SIZE]: '' }).maxClipboardBytes).toBeUndefined();
    expect(read({ [Setting.MAX_CLIPBOARD_SIZE]: '0' }).maxClipboardBytes).toBeUndefined();
    expect(read({ [Setting.MAX_CLIPBOARD_SIZE]: 'lots' }).maxClipboardBytes).toBe(
      DEFAULT_MAX_CLIPBOARD_BYTES,
    );
    expect(read({ [Setting.MAX_CLIPBOARD_SIZE]: 8 }).maxClipboardBytes).toBe(DEFAULT_MAX_CLIPBOARD_BYTES);
  });

  it('pass nothing on that is of another type than declared', () => {
    const settings = read({
      [Setting.FORMAT]: '--output=/etc/passwd',
      [Setting.INCLUDE_TREE]: 'no',
      [Setting.ALWAYS_IGNORE]: '*.log',
      [Setting.TOKEN_BUDGET]: '--diff',
      [Setting.CFC_PATH]: ['/bin/sh'],
    });
    expect(settings).toMatchObject({
      format: 'plain',
      includeTree: true,
      alwaysIgnore: [],
      tokenBudget: undefined,
      cfcPath: '',
    });
    expect(read({ [Setting.ALWAYS_IGNORE]: ['a', 7, null, 'b'] }).alwaysIgnore).toEqual(['a', 'b']);
    expect(read({ [Setting.TOKEN_BUDGET]: '0' }).tokenBudget).toBeUndefined();
  });

  it('become the filters of a run: the layout, and no filter', () => {
    expect(filtersOf(read({ [Setting.FORMAT]: 'xml', [Setting.RESPECT_GITIGNORE]: false }))).toEqual({
      format: 'xml',
      ignorePatterns: [],
      respectIgnoreFiles: false,
      includeTree: true,
    });
  });
});
