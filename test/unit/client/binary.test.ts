import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runsOn } from '../../../src/client/binary/bundle';
import { CachingBinaryProvider } from '../../../src/client/binary/provider';
import { resolveBinary } from '../../../src/client/binary/resolver';
import { verifyBinary } from '../../../src/client/binary/verifier';
import { CfcExecutor } from '../../../src/client/exec/executor';
import {
  CfcCapabilities,
  compareVersions,
  Feature,
  REQUIRED_FEATURES,
  KEEP_TO_PROJECT_VERSION,
} from '../../../src/client/model/capabilities';
import { CfcBinaryError, type BinaryProblem } from '../../../src/client/model/errors';
import { FakeRunner, fixture, temporaryDirectory, write } from '../helpers';

const unix = process.platform !== 'win32';

async function problemOf(attempt: Promise<unknown>): Promise<BinaryProblem> {
  const error = await attempt.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  if (!(error instanceof CfcBinaryError)) throw new Error(`Expected a CfcBinaryError, got ${String(error)}`);
  return error.problem;
}

/** An installation of the extension with a bundle for a target. */
function installation(target = `${process.platform}-${process.arch}`): {
  extensionPath: string;
  storagePath: string;
  executable: string;
} {
  const extensionPath = path.join(temporaryDirectory(), 'extension');
  const name = target.startsWith('win32') ? 'cfc.exe' : 'cfc';
  write(extensionPath, {
    [`bin/${name}`]: 'binary',
    'bin/cfc-bundle.json': JSON.stringify({ version: '0.8.0', target, executable: name, hosts: [target] }),
  });
  const executable = path.join(extensionPath, 'bin', name);
  fs.chmodSync(executable, 0o755);
  return { extensionPath, storagePath: path.join(extensionPath, '..', 'storage'), executable };
}

describe('which executable is run', () => {
  it('is the bundled one when the settings name none', async () => {
    const { executable, ...environment } = installation();
    expect(await resolveBinary('  ', environment)).toEqual({ path: executable, bundledVersion: '0.8.0' });
  });

  it('is the one the settings name, also below the home directory', async () => {
    const home = temporaryDirectory();
    write(home, { 'bin/cfc': '' });
    fs.chmodSync(path.join(home, 'bin', 'cfc'), 0o755);
    const environment = { ...installation(), home };
    expect(await resolveBinary('~/bin/cfc', environment)).toEqual({ path: path.join(home, 'bin', 'cfc') });
  });

  it('says that the configured path names no file, or a directory', async () => {
    const directory = temporaryDirectory();
    const environment = installation();
    expect(await problemOf(resolveBinary(path.join(directory, 'missing'), environment))).toEqual({
      kind: 'custom_not_found',
      path: path.join(directory, 'missing'),
    });
    expect((await problemOf(resolveBinary(directory, environment))).kind).toBe('custom_not_found');
  });

  it.runIf(unix)('says that the configured file may not be executed', async () => {
    const directory = temporaryDirectory();
    write(directory, { cfc: '' });
    fs.chmodSync(path.join(directory, 'cfc'), 0o644);
    expect((await problemOf(resolveBinary(path.join(directory, 'cfc'), installation()))).kind).toBe(
      'custom_not_executable',
    );
  });

  it('says that an installation holds no cfc, or one of another platform', async () => {
    const empty = { extensionPath: temporaryDirectory(), storagePath: temporaryDirectory() };
    // The universal package: no bin/ at all.
    expect(
      await problemOf(resolveBinary('', { ...empty, host: { platform: 'freebsd', arch: 'x64' } })),
    ).toEqual({
      kind: 'unsupported_platform',
      platform: 'freebsd',
      arch: 'x64',
    });

    const other = installation('linux-x64');
    expect(
      await problemOf(resolveBinary('', { ...other, host: { platform: 'linux', arch: 'arm64' } })),
    ).toEqual({
      kind: 'unsupported_platform',
      platform: 'linux',
      arch: 'arm64',
    });

    const gone = installation();
    fs.rmSync(gone.executable);
    expect(await problemOf(resolveBinary('', gone))).toEqual({
      kind: 'bundle_missing',
      expectedAt: gone.executable,
    });
  });

  it('does not take a manifest that names a path instead of a file beside it', async () => {
    const environment = installation();
    const manifest = path.join(environment.extensionPath, 'bin', 'cfc-bundle.json');
    fs.writeFileSync(
      manifest,
      JSON.stringify({ version: '0.8.0', target: 'x', executable: '../../../usr/bin/env' }),
    );
    expect((await problemOf(resolveBinary('', environment))).kind).toBe('unsupported_platform');
  });

  it.runIf(unix)('sets the executable bit of the bundled cfc if it got lost on the way', async () => {
    const environment = installation();
    fs.chmodSync(environment.executable, 0o644);
    const resolved = await resolveBinary('', environment);
    expect(resolved.path).toBe(environment.executable);
    expect(fs.statSync(environment.executable).mode & 0o100).toBe(0o100);
  });

  it('runs where the package says its cfc runs, and nowhere else', () => {
    const windows = { hosts: ['win32-x64', 'win32-arm64'] };
    expect(runsOn(windows, { platform: 'win32', arch: 'arm64' })).toBe(true);
    expect(runsOn(windows, { platform: 'win32', arch: 'x64' })).toBe(true);
    expect(runsOn(windows, { platform: 'linux', arch: 'x64' })).toBe(false);
    expect(runsOn({ hosts: [] }, { platform: 'linux', arch: 'x64' })).toBe(false);
  });

  it.runIf(unix)(
    'copies a bundled cfc it may not make executable once, and uses that copy from then on',
    async () => {
      const environment = installation();
      fs.chmodSync(environment.executable, 0o644);
      fs.chmodSync(path.dirname(environment.executable), 0o555);
      // Whoever may do everything (root in a container) can set the bit after all: nothing to copy then.
      const mayNot = await fs.promises.chmod(environment.executable, 0o755).then(
        () => false,
        () => true,
      );
      try {
        if (!mayNot) return;
        const first = await resolveBinary('', environment);
        expect(first.path.startsWith(environment.storagePath)).toBe(true);
        expect(fs.statSync(first.path).mode & 0o100).toBe(0o100);
        const copied = fs.statSync(first.path).mtimeMs;
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect((await resolveBinary('', environment)).path).toBe(first.path);
        expect(fs.statSync(first.path).mtimeMs).toBe(copied);
      } finally {
        fs.chmodSync(path.dirname(environment.executable), 0o755);
      }
    },
  );
});

describe('what a cfc has to be', () => {
  const executorWith = (stdout: string, exitCode = 0) =>
    new CfcExecutor(new FakeRunner(() => ({ stdout, exitCode })));

  it('takes a cfc that writes the schema and has every ability a run relies on', async () => {
    const verified = await verifyBinary(executorWith(fixture('changes-version.json')), { path: '/opt/cfc' });
    expect(verified.version.version).toBe('0.8.0');
    expect(new CfcCapabilities(verified.version.features)).toMatchObject({
      changed: true,
      tokenBudget: true,
      // cfc 0.8.0 cannot keep to its project; the next release says that it can.
      keepToProject: false,
    });
    const next = await verifyBinary(executorWith(fixture('keep-version.json')), { path: '/opt/cfc' });
    expect(next.version.version).toBe(KEEP_TO_PROJECT_VERSION);
    expect(new CfcCapabilities(next.version.features)).toMatchObject({
      changed: true,
      tokenBudget: true,
      keepToProject: true,
    });
  });

  it('takes a cfc without the changed files and the budget: those are asked for where they are used', async () => {
    const version = JSON.parse(fixture('changes-version.json')) as { features: string[]; version: string };
    version.version = '0.7.0';
    version.features = [...REQUIRED_FEATURES];
    const verified = await verifyBinary(executorWith(JSON.stringify(version)), { path: '/opt/cfc' });
    expect(new CfcCapabilities(verified.version.features)).toMatchObject({
      changed: false,
      tokenBudget: false,
      missingRequired: [],
    });
  });

  it('refuses a cfc that is too old, with its version, the one that is needed and what it lacks', async () => {
    expect(
      await problemOf(verifyBinary(executorWith(fixture('version.json')), { path: '/opt/cfc' })),
    ).toEqual({
      kind: 'too_old',
      path: '/opt/cfc',
      version: '0.6.0',
      minimum: '0.7.0',
      missing: [Feature.DIRECTORIES_IN_FILES, Feature.IGNORE_FILES_ABOVE, Feature.TREE_SELECTION],
    });
  });

  it('refuses another schema, and a program that is no cfc', async () => {
    const schema = await problemOf(verifyBinary(executorWith('{"schema_version":2}'), { path: '/opt/cfc' }));
    expect(schema).toEqual({ kind: 'incompatible_schema', path: '/opt/cfc', found: 2, supported: 1 });
    const other = await problemOf(verifyBinary(executorWith('usage: env [-i]', 1), { path: '/usr/bin/env' }));
    expect(other).toMatchObject({ kind: 'not_runnable', path: '/usr/bin/env' });
  });

  it('compares versions by their numbers', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('0.7.0', '0.7.0')).toBe(0);
    expect(compareVersions('0.6.0', '0.7.0')).toBeLessThan(0);
    expect(compareVersions('0.8.0-rc.1', '0.8.0')).toBe(0);
    expect(compareVersions('next', '0.7.0')).toBeUndefined();
  });
});

describe('asking a cfc once', () => {
  it('asks again only when the path or the file changes, and does not remember a failure', async () => {
    const environment = installation();
    let customPath = '';
    let answer = 'no cfc';
    const runner = new FakeRunner(() => ({ stdout: answer }));
    const provider = new CachingBinaryProvider(new CfcExecutor(runner), () => customPath, environment);

    await expect(provider.get()).rejects.toBeInstanceOf(CfcBinaryError);
    expect(provider.known()).toBeUndefined();

    answer = fixture('changes-version.json');
    expect((await provider.get()).bundledVersion).toBe('0.8.0');
    await provider.get();
    expect(runner.requests).toHaveLength(2);
    expect(provider.known()?.version.version).toBe('0.8.0');

    // The file was replaced: another size.
    fs.writeFileSync(environment.executable, 'another binary');
    await provider.get();
    expect(runner.requests).toHaveLength(3);

    // Another path in the settings: what is known is no longer the cfc in use.
    const own = path.join(temporaryDirectory(), 'cfc');
    fs.writeFileSync(own, '');
    fs.chmodSync(own, 0o755);
    customPath = own;
    expect(provider.known()).toBeUndefined();
    expect((await provider.get()).path).toBe(own);
    expect(runner.requests[3]?.executable).toBe(own);
  });
});
