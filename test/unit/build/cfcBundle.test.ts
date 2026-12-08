import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { BUNDLE_DIRECTORY, BUNDLE_MANIFEST, readBundle } from '../../../src/client/binary/bundle';
import {
  archiveUrl,
  BUNDLE_MANIFEST as BUILD_MANIFEST,
  ChecksumMismatchError,
  hostTarget,
  installBundle,
  obtainArchive,
  parsePins,
  readPins,
  readTarGz,
  readZip,
  sha256,
} from '../../../scripts/lib/cfc-bundle.mjs';
import { REPOSITORY_ROOT, temporaryDirectory } from '../helpers';

/** A tar header and the content of one file, as `tar` writes them. */
function tarEntry(name: string, content: string, mode = 0o644): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0);
  header.write(mode.toString(8).padStart(7, '0') + '\0', 100);
  header.write(Buffer.byteLength(content).toString(8).padStart(11, '0') + '\0', 124);
  header.write('0', 156);
  header.write('ustar\0', 257);
  const data = Buffer.alloc(Math.ceil(Buffer.byteLength(content) / 512) * 512);
  data.write(content);
  return Buffer.concat([header, data]);
}

function tarGz(files: Record<string, string>): Buffer {
  const entries = Object.entries(files).map(([name, content]) =>
    tarEntry(name, content, name.endsWith('/cfc') ? 0o755 : 0o644),
  );
  return zlib.gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));
}

/** A zip with one deflated and one stored entry, written by hand as the format describes it. */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  Object.entries(files).forEach(([name, content], index) => {
    const method = index % 2 === 0 ? 8 : 0;
    const raw = Buffer.from(content);
    const data = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.write(name, 30);
    const entry = Buffer.alloc(46 + name.length);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    entry.write(name, 46);
    locals.push(local, data);
    central.push(entry);
    offset += local.length + data.length;
  });
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length, 8);
  end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const ARCHIVE = tarGz({
  'cfc-9.9.9-test-target/cfc': '#!/bin/sh\necho cfc\n',
  'cfc-9.9.9-test-target/LICENSE': 'MIT\n',
  'cfc-9.9.9-test-target/cl100k_base.vocab.LICENSE': 'vocabulary\n',
  'cfc-9.9.9-test-target/cfc-mcp': 'not wanted\n',
});

function pins(sha: string) {
  return parsePins(
    JSON.stringify({
      version: '9.9.9',
      baseUrl: 'https://example.invalid/releases/download',
      targets: {
        'linux-x64': { rustTarget: 'test-target', archive: 'tar.gz', sha256: sha, hosts: ['linux-x64'] },
      },
    }),
  );
}

describe('the pinned cfc release', () => {
  it('is one version with a checksum for each platform a package is built for', async () => {
    const pinned = await readPins();
    expect(Object.keys(pinned.targets).sort()).toEqual([
      'alpine-x64',
      'darwin-arm64',
      'darwin-x64',
      'linux-x64',
      'win32-arm64',
      'win32-x64',
    ]);
    // The static binary runs on every Linux: the package for Alpine holds the same archive.
    expect(pinned.targets['alpine-x64']).toEqual(pinned.targets['linux-x64']);
    // There is no cfc for Windows on arm64: its package holds the x64 one, which its emulation runs.
    expect(pinned.targets['win32-arm64']).toEqual({ ...pinned.targets['win32-x64'], hosts: ['win32-arm64'] });
    expect(pinned.targets['linux-x64']?.rustTarget).toBe('x86_64-unknown-linux-musl');
    expect(archiveUrl(pinned, 'win32-x64')).toBe(
      `https://github.com/src-dbgr/context-file-concat/releases/download/v${pinned.version}/cfc-${pinned.version}-x86_64-pc-windows-msvc.zip`,
    );
  });

  it('is named by no other file: version and checksums have one source', () => {
    const pinned = JSON.parse(fs.readFileSync(path.join(REPOSITORY_ROOT, 'cfc-binaries.json'), 'utf8')) as {
      targets: Record<string, { sha256: string }>;
    };
    const checksums = Object.values(pinned.targets).map((target) => target.sha256);
    for (const file of [
      'package.json',
      'README.md',
      'esbuild.mjs',
      'scripts/lib/cfc-bundle.mjs',
      'scripts/package.mjs',
    ]) {
      const text = fs.readFileSync(path.join(REPOSITORY_ROOT, file), 'utf8');
      for (const checksum of checksums) expect(text, file).not.toContain(checksum);
    }
  });

  it('writes the manifest under the name the extension reads it by, and the extension reads what the build writes', async () => {
    expect(BUNDLE_MANIFEST).toBe(BUILD_MANIFEST);
    const directory = temporaryDirectory();
    const pinned = pins(sha256(ARCHIVE));
    await installBundle(pinned, 'linux-x64', {
      binDirectory: path.join(directory, BUNDLE_DIRECTORY),
      cacheDirectory: path.join(directory, 'cache'),
      licensesDirectory: null,
      download: () => Promise.resolve(ARCHIVE),
    });
    expect(await readBundle(directory)).toEqual({
      version: '9.9.9',
      target: 'linux-x64',
      executable: path.join(directory, BUNDLE_DIRECTORY, 'cfc'),
      hosts: ['linux-x64'],
    });
  });

  it('does not take a target by a name every object has', () => {
    expect(() => archiveUrl(pins(sha256(ARCHIVE)), 'constructor')).toThrow(
      /No cfc is pinned for the target 'constructor'/,
    );
  });

  it('refuses pins without a checksum or with an address that is not https', () => {
    expect(() => parsePins('{"version":"1.0.0","baseUrl":"http://example.invalid","targets":{}}')).toThrow(
      /https/,
    );
    expect(() =>
      parsePins(
        '{"version":"1.0.0","baseUrl":"https://example.invalid","targets":{"linux-x64":{"rustTarget":"t","archive":"tar.gz","sha256":"abc"}}}',
      ),
    ).toThrow(/SHA-256/);
  });

  it('maps the machine of the build to its target', async () => {
    const pinned = await readPins();
    expect(hostTarget(pinned, { platform: 'darwin', arch: 'arm64' })).toBe('darwin-arm64');
    expect(hostTarget(pinned, { platform: 'linux', arch: 'x64' })).toBe('linux-x64');
    expect(hostTarget(pinned, { platform: 'win32', arch: 'arm64' })).toBe('win32-arm64');
    expect(hostTarget(pinned, { platform: 'linux', arch: 'arm64' })).toBeUndefined();
  });
});

describe('downloading an archive', () => {
  it('stops the build on a wrong checksum, keeps nothing and leaves bin/ as it was', async () => {
    const directory = temporaryDirectory();
    const binDirectory = path.join(directory, 'bin');
    fs.mkdirSync(binDirectory);
    fs.writeFileSync(path.join(binDirectory, 'cfc'), 'the cfc of an earlier build');
    const tampered = Buffer.concat([ARCHIVE, Buffer.from('x')]);

    const build = installBundle(pins(sha256(ARCHIVE)), 'linux-x64', {
      binDirectory,
      cacheDirectory: path.join(directory, 'cache'),
      licensesDirectory: null,
      download: () => Promise.resolve(tampered),
    });

    await expect(build).rejects.toBeInstanceOf(ChecksumMismatchError);
    await expect(build).rejects.toThrow(/does not have the pinned SHA-256/);
    expect(fs.existsSync(path.join(directory, 'cache'))).toBe(false);
    expect(fs.readFileSync(path.join(binDirectory, 'cfc'), 'utf8')).toBe('the cfc of an earlier build');
  });

  it('takes the executable and the two licenses out of a verified archive, and nothing else', async () => {
    const directory = temporaryDirectory();
    const binDirectory = path.join(directory, 'bin');
    const requested: string[] = [];

    const bundle = await installBundle(pins(sha256(ARCHIVE)), 'linux-x64', {
      binDirectory,
      cacheDirectory: path.join(directory, 'cache'),
      licensesDirectory: null,
      download: (url) => {
        requested.push(url);
        return Promise.resolve(ARCHIVE);
      },
    });

    expect(requested).toEqual([
      'https://example.invalid/releases/download/v9.9.9/cfc-9.9.9-test-target.tar.gz',
    ]);
    expect(bundle).toEqual({
      version: '9.9.9',
      target: 'linux-x64',
      executable: 'cfc',
      hosts: ['linux-x64'],
    });
    expect(fs.readdirSync(binDirectory).sort()).toEqual([
      'LICENSE',
      'cfc',
      'cfc-bundle.json',
      'cl100k_base.vocab.LICENSE',
    ]);
    expect(JSON.parse(fs.readFileSync(path.join(binDirectory, 'cfc-bundle.json'), 'utf8'))).toEqual(bundle);
    if (process.platform !== 'win32')
      expect(fs.statSync(path.join(binDirectory, 'cfc')).mode & 0o111).toBe(0o111);
  });

  it('downloads again when the cached file is not the pinned one, and not when it is', async () => {
    const cacheDirectory = path.join(temporaryDirectory(), 'cache');
    const pinned = pins(sha256(ARCHIVE));
    let downloads = 0;
    const download = () => {
      downloads++;
      return Promise.resolve(ARCHIVE);
    };

    await obtainArchive(pinned, 'linux-x64', { cacheDirectory, download });
    await obtainArchive(pinned, 'linux-x64', { cacheDirectory, download });
    expect(downloads).toBe(1);

    fs.writeFileSync(path.join(cacheDirectory, 'cfc-9.9.9-test-target.tar.gz'), 'cut off');
    expect((await obtainArchive(pinned, 'linux-x64', { cacheDirectory, download })).equals(ARCHIVE)).toBe(
      true,
    );
    expect(downloads).toBe(2);
  });

  it('stops the build when a license text of the release is not the committed copy', async () => {
    const directory = temporaryDirectory();
    const licensesDirectory = path.join(directory, 'licenses');
    fs.mkdirSync(licensesDirectory);
    fs.writeFileSync(path.join(licensesDirectory, 'cfc-LICENSE'), 'MIT\r\n');
    fs.writeFileSync(path.join(licensesDirectory, 'cl100k_base.vocab.LICENSE'), 'another vocabulary\n');

    const build = installBundle(pins(sha256(ARCHIVE)), 'linux-x64', {
      binDirectory: path.join(directory, 'bin'),
      cacheDirectory: path.join(directory, 'cache'),
      licensesDirectory,
      download: () => Promise.resolve(ARCHIVE),
    });

    await expect(build).rejects.toThrow(
      /licenses\/cl100k_base.vocab.LICENSE is not the cl100k_base.vocab.LICENSE/,
    );
  });
});

describe('reading an archive', () => {
  it('takes nothing from an archive that has two files of one name', () => {
    const twice = tarGz({ 'cfc-9.9.9/cfc': 'one', 'cfc-9.9.9/elsewhere/cfc': 'another' });
    expect(() => readTarGz(twice)).toThrow(/two files named cfc/);
    expect(() => readZip(zip({ 'a/LICENSE': 'one', 'b/LICENSE': 'another' }))).toThrow(
      /two files named LICENSE/,
    );
  });

  it('reads the files of a tar.gz by their names, with their modes', () => {
    const entries = readTarGz(ARCHIVE);
    expect([...entries.keys()].sort()).toEqual(['LICENSE', 'cfc', 'cfc-mcp', 'cl100k_base.vocab.LICENSE']);
    expect(entries.get('cfc')?.data.toString()).toBe('#!/bin/sh\necho cfc\n');
    expect(entries.get('cfc')?.mode).toBe(0o755);
  });

  it('reads the deflated and the stored files of a zip', () => {
    const entries = readZip(
      zip({ 'cfc-9.9.9-windows/cfc.exe': 'MZ'.repeat(600), 'cfc-9.9.9-windows/LICENSE': 'MIT\n' }),
    );
    expect(entries.get('cfc.exe')?.data.toString()).toBe('MZ'.repeat(600));
    expect(entries.get('LICENSE')?.data.toString()).toBe('MIT\n');
  });
});
