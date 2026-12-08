// @ts-check
/**
 * What a release is told from: the tag it is made of and the section the changelog has for it.
 *
 * The version of package.json is the one source of a release's number. The tag has to be that
 * version, and CHANGELOG.md has to hold a section for it: its text is what the release says.
 */

/**
 * The tag a version is released with.
 *
 * @param {string} version the version of package.json
 */
export function releaseTag(version) {
  return `v${version}`;
}

/**
 * The text CHANGELOG.md holds for a version: what stands below `## [<version>] - <date>`, up to
 * the heading of the next version. Undefined where there is no such section or nothing in it.
 *
 * @param {string} changelog the text of CHANGELOG.md
 * @param {string} version
 * @returns {string | undefined}
 */
export function changelogSection(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((line) => sectionVersion(line) === version);
  if (start < 0) return undefined;
  const length = lines.slice(start + 1).findIndex((line) => /^## /.test(line));
  const body = (length < 0 ? lines.slice(start + 1) : lines.slice(start + 1, start + 1 + length))
    // The definitions of the links, where the file ends with them, belong to no version.
    .filter((line) => !/^\[[^\]]+\]:\s/.test(line))
    .join('\n')
    .trim();
  return body === '' ? undefined : body;
}

/**
 * The version a line is the heading of, as in `## [1.2.3] - 2026-01-31`.
 *
 * @param {string} line
 * @returns {string | undefined}
 */
function sectionVersion(line) {
  return /^## \[([^\]]+)\](\s|$)/.exec(line)?.[1];
}

/**
 * The notes of the release a tag stands for, or why there is no such release.
 *
 * @param {{ tag: string, version: string, changelog: string }} release
 * @returns {{ ok: true, notes: string } | { ok: false, reason: string }}
 */
export function releaseNotes({ tag, version, changelog }) {
  const expected = releaseTag(version);
  if (tag !== expected) {
    return {
      ok: false,
      reason: `the tag is ${tag}, and package.json says ${version}: its tag is ${expected}`,
    };
  }
  const notes = changelogSection(changelog, version);
  if (notes === undefined) {
    return { ok: false, reason: `CHANGELOG.md has no section "## [${version}] - <date>" with a text` };
  }
  return { ok: true, notes };
}
