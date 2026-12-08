// @ts-check
/**
 * How the cfc executable gets into the extension: the build downloads the release archive that
 * `cfc-binaries.json` pins for a target, refuses one that does not hash to the pinned SHA-256, and
 * takes the executable and its two license files out of it into `bin/`.
 *
 * `cfc-binaries.json` is the single source of truth for the version and the checksums; nothing here
 * or in the extension names either.
 */
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as zlib from 'node:zlib';

export const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const PINS_FILE = path.join(REPOSITORY_ROOT, 'cfc-binaries.json');
export const BIN_DIRECTORY = path.join(REPOSITORY_ROOT, 'bin');
export const CACHE_DIRECTORY = path.join(REPOSITORY_ROOT, '.cache', 'cfc');
export const LICENSES_DIRECTORY = path.join(REPOSITORY_ROOT, 'licenses');

/** The file in `bin/` that tells the extension what is bundled. Its fields are read by `src/client/binary/bundle.ts`. */
export const BUNDLE_MANIFEST = 'cfc-bundle.json';

/** The license files of a release archive, and the names of their copies in `licenses/`. */
export const LICENSE_FILES = /** @type {const} */ ({
  LICENSE: 'cfc-LICENSE',
  'cl100k_base.vocab.LICENSE': 'cl100k_base.vocab.LICENSE',
});

/**
 * @typedef {{ rustTarget: string, archive: 'tar.gz' | 'zip', sha256: string, hosts: string[] }} PinnedTarget
 * @typedef {{ version: string, baseUrl: string, targets: Record<string, PinnedTarget> }} Pins
 * @typedef {{ data: Buffer, mode: number }} ArchiveEntry
 * @typedef {(url: string) => Promise<Buffer>} Download
 */

/** As long as the download of one archive may take. */
const DOWNLOAD_TIMEOUT_MS = 120_000;

/** An archive that is not the one that was pinned. The build stops. */
export class ChecksumMismatchError extends Error {
  /**
   * @param {string} name
   * @param {string} expected
   * @param {string} actual
   */
  constructor(name, expected, actual) {
    super(
      `${name} does not have the pinned SHA-256.\n  expected ${expected}\n  actual   ${actual}\n` +
        'The archive was discarded. If the release was changed on purpose, update cfc-binaries.json from its SHA256SUMS.',
    );
    this.name = 'ChecksumMismatchError';
    this.expected = expected;
    this.actual = actual;
  }
}

/**
 * @param {string} [file]
 * @returns {Promise<Pins>}
 */
export async function readPins(file = PINS_FILE) {
  return parsePins(await fs.readFile(file, 'utf8'));
}

/**
 * @param {string} text
 * @returns {Pins}
 */
export function parsePins(text) {
  const pins = JSON.parse(text);
  if (typeof pins.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(pins.version)) {
    throw new Error('cfc-binaries.json: "version" is not a version');
  }
  if (typeof pins.baseUrl !== 'string' || !pins.baseUrl.startsWith('https://')) {
    throw new Error('cfc-binaries.json: "baseUrl" is not an https URL');
  }
  for (const [target, pinned] of Object.entries(pins.targets ?? {})) {
    if (!/^[a-z0-9_-]+$/.test(pinned.rustTarget ?? ''))
      throw new Error(`cfc-binaries.json: ${target} has no rustTarget`);
    if (pinned.archive !== 'tar.gz' && pinned.archive !== 'zip') {
      throw new Error(`cfc-binaries.json: ${target} has an archive that is neither tar.gz nor zip`);
    }
    if (!/^[0-9a-f]{64}$/.test(pinned.sha256 ?? ''))
      throw new Error(`cfc-binaries.json: ${target} has no SHA-256`);
  }
  if (Object.keys(pins.targets ?? {}).length === 0) throw new Error('cfc-binaries.json: no targets');
  return { version: pins.version, baseUrl: pins.baseUrl, targets: pins.targets };
}

/**
 * @param {Pins} pins
 * @param {string} target
 * @returns {PinnedTarget}
 */
export function pinnedTarget(pins, target) {
  const pinned = Object.hasOwn(pins.targets, target) ? pins.targets[target] : undefined;
  if (!pinned) {
    throw new Error(
      `No cfc is pinned for the target '${target}'. Pinned: ${Object.keys(pins.targets).join(', ')}`,
    );
  }
  return pinned;
}

/**
 * @param {Pins} pins
 * @param {string} target
 */
export function archiveName(pins, target) {
  const pinned = pinnedTarget(pins, target);
  return `cfc-${pins.version}-${pinned.rustTarget}.${pinned.archive}`;
}

/**
 * @param {Pins} pins
 * @param {string} target
 */
export function archiveUrl(pins, target) {
  return `${pins.baseUrl.replace(/\/+$/, '')}/v${pins.version}/${archiveName(pins, target)}`;
}

/** @param {Uint8Array} bytes */
export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * @param {string} name
 * @param {Uint8Array} bytes
 * @param {string} expected
 * @throws {ChecksumMismatchError}
 */
export function verifyChecksum(name, bytes, expected) {
  const actual = sha256(bytes);
  if (actual !== expected.toLowerCase()) throw new ChecksumMismatchError(name, expected, actual);
}

/** @type {Download} */
async function download(url) {
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/**
 * The archive of a target, verified: from the cache if the file there has the pinned checksum,
 * else downloaded. An archive that does not match is never kept and never returned.
 *
 * @param {Pins} pins
 * @param {string} target
 * @param {{ cacheDirectory?: string, download?: Download }} [options]
 * @returns {Promise<Buffer>}
 */
export async function obtainArchive(pins, target, options = {}) {
  const { cacheDirectory = CACHE_DIRECTORY, download: get = download } = options;
  const name = archiveName(pins, target);
  const expected = pinnedTarget(pins, target).sha256;
  const cached = path.join(cacheDirectory, name);
  try {
    const bytes = await fs.readFile(cached);
    if (sha256(bytes) === expected) return bytes;
    // A file that was cut off, or one of another release under the same name: downloaded again.
    await fs.rm(cached, { force: true });
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error;
  }
  const bytes = await get(archiveUrl(pins, target));
  verifyChecksum(name, bytes, expected);
  await fs.mkdir(cacheDirectory, { recursive: true });
  const partial = `${cached}.${process.pid}.part`;
  await fs.writeFile(partial, bytes);
  await fs.rename(partial, cached);
  return bytes;
}

/**
 * Files are taken out of an archive by the last name of their path. Two files of one name in
 * different directories would make that ambiguous: the archive is then not what a release of cfc
 * is, and nothing is taken from it.
 *
 * @param {Map<string, ArchiveEntry>} entries
 * @param {string} name the path of the file in the archive
 * @param {ArchiveEntry} entry
 */
function add(entries, name, entry) {
  const base = path.posix.basename(name);
  if (entries.has(base)) throw new Error(`The archive holds two files named ${base}`);
  entries.set(base, entry);
}

/**
 * The regular files of a `.tar.gz`, by the last name of their path.
 *
 * @param {Uint8Array} bytes
 * @returns {Map<string, ArchiveEntry>}
 */
export function readTarGz(bytes) {
  const tar = zlib.gunzipSync(bytes);
  /** @type {Map<string, ArchiveEntry>} */
  const entries = new Map();
  const text = (/** @type {number} */ from, /** @type {number} */ to) =>
    tar.subarray(from, to).toString('utf8').replace(/\0.*$/s, '');
  for (let offset = 0; offset + 512 <= tar.length;) {
    const name = text(offset, offset + 100);
    if (name === '') break;
    const size = parseInt(text(offset + 124, offset + 136).trim() || '0', 8);
    const type = text(offset + 156, offset + 157);
    const data = tar.subarray(offset + 512, offset + 512 + size);
    if (type === '0' || type === '') {
      const prefix = text(offset + 345, offset + 500);
      const mode = parseInt(text(offset + 100, offset + 108).trim() || '0', 8);
      add(entries, prefix ? `${prefix}/${name}` : name, { data: Buffer.from(data), mode });
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return entries;
}

/**
 * The files of a `.zip`, by the last name of their path.
 *
 * @param {Uint8Array} bytes
 * @returns {Map<string, ArchiveEntry>}
 */
export function readZip(bytes) {
  const zip = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('Not a zip archive: no end of central directory');
  const count = zip.readUInt16LE(end + 10);
  /** @type {Map<string, ArchiveEntry>} */
  const entries = new Map();
  let offset = zip.readUInt32LE(end + 16);
  for (let index = 0; index < count; index++) {
    if (zip.readUInt32LE(offset) !== 0x02014b50)
      throw new Error('Not a zip archive: broken central directory');
    const method = zip.readUInt16LE(offset + 10);
    const compressedSize = zip.readUInt32LE(offset + 20);
    const nameLength = zip.readUInt16LE(offset + 28);
    const extraLength = zip.readUInt16LE(offset + 30);
    const commentLength = zip.readUInt16LE(offset + 32);
    const local = zip.readUInt32LE(offset + 42);
    const name = zip.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    offset += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    const dataStart = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(dataStart, dataStart + compressedSize);
    if (method !== 0 && method !== 8)
      throw new Error(`${name}: compression method ${method} is not supported`);
    add(entries, name, { data: method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw), mode: 0o644 });
  }
  return entries;
}

/** @param {string} target */
export function executableName(target) {
  return target.startsWith('win32-') ? 'cfc.exe' : 'cfc';
}

/**
 * Line ends aside, as git may check a text out with either.
 *
 * @param {Uint8Array} bytes
 */
function normalized(bytes) {
  return Buffer.from(bytes).toString('utf8').replace(/\r\n/g, '\n');
}

/**
 * Puts the cfc of a target into `bin/`: the executable, its two license files as the release
 * ships them, and the manifest the extension reads. Whatever was in `bin/` before is removed, so
 * a package never holds the executable of another target.
 *
 * The license texts of the archive are compared with the copies in `licenses/`: a release that
 * changed one fails the build until the copy is updated.
 *
 * @param {Pins} pins
 * @param {string} target
 * @param {{ binDirectory?: string, cacheDirectory?: string, licensesDirectory?: string | null, download?: Download }} [options]
 * @returns {Promise<{ executable: string, version: string, target: string, hosts: string[] }>}
 */
export async function installBundle(pins, target, options = {}) {
  const { binDirectory = BIN_DIRECTORY, licensesDirectory = LICENSES_DIRECTORY } = options;
  const pinned = pinnedTarget(pins, target);
  const archive = await obtainArchive(pins, target, options);
  const entries = pinned.archive === 'zip' ? readZip(archive) : readTarGz(archive);
  const executable = executableName(target);
  const take = (/** @type {string} */ name) => {
    const entry = entries.get(name);
    if (!entry) throw new Error(`${archiveName(pins, target)} holds no ${name}`);
    return entry.data;
  };

  if (licensesDirectory !== null) {
    for (const [name, copy] of Object.entries(LICENSE_FILES)) {
      const committed = await fs.readFile(path.join(licensesDirectory, copy));
      if (normalized(committed) !== normalized(take(name))) {
        throw new Error(
          `licenses/${copy} is not the ${name} of ${archiveName(pins, target)}. ` +
            'The release changed a license text: copy the new one (see licenses/README.md).',
        );
      }
    }
  }

  await fs.rm(binDirectory, { recursive: true, force: true });
  await fs.mkdir(binDirectory, { recursive: true });
  await fs.writeFile(path.join(binDirectory, executable), take(executable), { mode: 0o755 });
  await fs.chmod(path.join(binDirectory, executable), 0o755);
  for (const name of Object.keys(LICENSE_FILES)) {
    await fs.writeFile(path.join(binDirectory, name), take(name), { mode: 0o644 });
  }
  const manifest = { version: pins.version, target, executable, hosts: pinned.hosts };
  await fs.writeFile(path.join(binDirectory, BUNDLE_MANIFEST), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

/**
 * The target of the machine the build runs on: the first one whose cfc runs there, as its `hosts`
 * say.
 *
 * @param {Pins} pins
 * @param {{ platform?: string, arch?: string }} [host]
 * @returns {string | undefined} `undefined` where no cfc is pinned for it
 */
export function hostTarget(pins, host = {}) {
  const { platform = process.platform, arch = process.arch } = host;
  return Object.keys(pins.targets).find((target) =>
    pins.targets[target]?.hosts.includes(`${platform}-${arch}`),
  );
}

/** The package without a cfc: what VS Code installs where there is no package of the platform. */
export const UNIVERSAL = 'universal';

/**
 * Empties `bin/`: the universal package holds no cfc, and says so when it is asked for one.
 *
 * @param {string} [binDirectory]
 */
export async function removeBundle(binDirectory = BIN_DIRECTORY) {
  await fs.rm(binDirectory, { recursive: true, force: true });
}

/**
 * What `bin/` holds at the moment, if anything.
 *
 * @param {string} [binDirectory]
 * @returns {Promise<{ version: string, target: string, executable: string, hosts?: string[] } | undefined>}
 */
export async function installedBundle(binDirectory = BIN_DIRECTORY) {
  try {
    const manifest = JSON.parse(await fs.readFile(path.join(binDirectory, BUNDLE_MANIFEST), 'utf8'));
    await fs.access(path.join(binDirectory, manifest.executable));
    return manifest;
  } catch {
    return undefined;
  }
}
