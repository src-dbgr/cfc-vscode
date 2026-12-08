// @ts-check
/**
 * Prints the notes of a release, which is the section of CHANGELOG.md for the version:
 *
 *   node scripts/release-notes.mjs v1.2.3
 *
 * It refuses a tag that is not `v` and the version of package.json, and a version the changelog
 * has no section for. The release workflow asks it before anything is built, and again for the
 * text of the GitHub release. It reads two files and nothing else: no dependency is needed.
 */
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { releaseNotes } from './lib/release-notes.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tag = process.argv[2];
if (!tag) {
  console.error('Usage: node scripts/release-notes.mjs <tag>');
  process.exit(2);
}
const { version } = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const changelog = await fs.readFile(path.join(root, 'CHANGELOG.md'), 'utf8');
const result = releaseNotes({ tag, version, changelog });
if (!result.ok) {
  console.error(`No release: ${result.reason}.`);
  process.exit(1);
}
console.log(result.notes);
