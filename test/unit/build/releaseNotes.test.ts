import { describe, expect, it } from 'vitest';
import { changelogSection, releaseNotes, releaseTag } from '../../../scripts/lib/release-notes.mjs';

const CHANGELOG = [
  '# Changelog',
  '',
  'All notable changes are documented here.',
  '',
  '## [Unreleased]',
  '',
  '## [1.1.0] - 2026-02-01',
  '',
  '### Added',
  '',
  '- A second thing.',
  '',
  '## [1.0.0] - 2026-01-01',
  '',
  '### Added',
  '',
  '- A first thing,',
  '  on two lines.',
  '',
  '[1.1.0]: https://example.com/compare/v1.0.0...v1.1.0',
  '',
].join('\n');

describe('the section of the changelog for a version', () => {
  it('is what stands between its heading and the next one', () => {
    expect(changelogSection(CHANGELOG, '1.1.0')).toBe('### Added\n\n- A second thing.');
  });

  it('ends with the file for the oldest version, without the definitions of the links', () => {
    expect(changelogSection(CHANGELOG, '1.0.0')).toBe('### Added\n\n- A first thing,\n  on two lines.');
  });

  it('is read from a file with the line ends of Windows', () => {
    expect(changelogSection(CHANGELOG.replaceAll('\n', '\r\n'), '1.1.0')).toBe(
      '### Added\n\n- A second thing.',
    );
  });

  it('is found below a heading without a date', () => {
    expect(changelogSection('## [1.1.0]\n\n- A thing.\n\n## [1.0.0] - 2026-01-01\n\n- Old.\n', '1.1.0')).toBe(
      '- A thing.',
    );
  });

  it('ends at a heading of the same level that names no version', () => {
    expect(
      changelogSection('## [1.1.0] - 2026-02-01\n\n- A thing.\n\n## Older versions\n\nElsewhere.\n', '1.1.0'),
    ).toBe('- A thing.');
  });

  it('is none for a version without a heading', () => {
    expect(changelogSection(CHANGELOG, '2.0.0')).toBeUndefined();
    // 1.1.0 is not 1.1.
    expect(changelogSection(CHANGELOG, '1.1')).toBeUndefined();
  });

  it('is none where the heading has nothing below it', () => {
    expect(changelogSection(CHANGELOG, 'Unreleased')).toBeUndefined();
  });
});

describe('the notes of a release', () => {
  it('are the section of the version the tag names', () => {
    expect(releaseNotes({ tag: 'v1.1.0', version: '1.1.0', changelog: CHANGELOG })).toEqual({
      ok: true,
      notes: '### Added\n\n- A second thing.',
    });
  });

  it('are refused for a tag that is not the version of package.json', () => {
    expect(releaseTag('1.1.0')).toBe('v1.1.0');
    for (const tag of ['v1.0.0', '1.1.0', 'v1.1.0-rc.1', 'v1.1']) {
      const result = releaseNotes({ tag, version: '1.1.0', changelog: CHANGELOG });
      expect(result).toMatchObject({ ok: false });
      expect(result.ok ? '' : result.reason).toContain(tag);
    }
  });

  it('are refused for a version the changelog has no section for', () => {
    const result = releaseNotes({ tag: 'v2.0.0', version: '2.0.0', changelog: CHANGELOG });
    expect(result).toMatchObject({ ok: false });
    expect(result.ok ? '' : result.reason).toContain('## [2.0.0]');
  });
});
