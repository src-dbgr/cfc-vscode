import { describe, expect, it } from 'vitest';
import { decideTarget, readVsceCommandLine } from '../../../scripts/lib/vsce-target.mjs';

const known = ['darwin-arm64', 'linux-x64', 'win32-x64', 'universal'];
const vsce = (rest: string) => `node /repo/node_modules/@vscode/vsce/vsce ${rest}`;

describe('the command line of vsce', () => {
  it('names the verb and the targets, however they are written', () => {
    expect(readVsceCommandLine(vsce('package --target darwin-arm64'))).toEqual({
      vsce: true,
      verb: 'package',
      targets: ['darwin-arm64'],
    });
    expect(readVsceCommandLine(vsce('package -t linux-x64 --out x.vsix'))).toMatchObject({
      targets: ['linux-x64'],
    });
    expect(readVsceCommandLine(vsce('package --target=win32-x64'))).toMatchObject({ targets: ['win32-x64'] });
    expect(readVsceCommandLine(vsce('package --out x.vsix'))).toMatchObject({ verb: 'package', targets: [] });
    expect(readVsceCommandLine('node /usr/local/bin/vsce publish --target linux-x64 darwin-arm64')).toEqual({
      vsce: true,
      verb: 'publish',
      targets: ['linux-x64', 'darwin-arm64'],
    });
    expect(readVsceCommandLine(vsce('package -t linux-x64 -t darwin-arm64'))).toMatchObject({
      targets: ['linux-x64', 'darwin-arm64'],
    });
  });

  it('is not that of another program, or of a vsce that packages nothing', () => {
    expect(readVsceCommandLine('npm run vscode:prepublish')).toEqual({ vsce: false });
    expect(readVsceCommandLine('node scripts/package.mjs --target linux-x64')).toEqual({ vsce: false });
    expect(readVsceCommandLine(vsce('ls'))).toEqual({ vsce: false });
    expect(readVsceCommandLine('/bin/zsh -c my-vsce-wrapper package --target x')).toEqual({ vsce: false });
  });
});

describe('the target a package is built for', () => {
  const decide = (fromEnvironment: string | undefined, commandLine: string | undefined) =>
    decideTarget({ fromEnvironment, commandLine, known });

  it('is the one npm run package names, with the vsce it started saying the same', () => {
    expect(decide('linux-x64', vsce('package --target linux-x64 --out dist/vsix/x.vsix'))).toEqual({
      ok: true,
      target: 'linux-x64',
    });
    // Where the command line of vsce cannot be read (Windows), the environment is all there is.
    expect(decide('win32-x64', undefined)).toEqual({ ok: true, target: 'win32-x64' });
  });

  it('is the one a vsce that was called by hand was given', () => {
    expect(decide(undefined, vsce('package --target darwin-arm64'))).toEqual({
      ok: true,
      target: 'darwin-arm64',
    });
    expect(decide('', vsce('package -t darwin-arm64'))).toEqual({ ok: true, target: 'darwin-arm64' });
  });

  it('is the universal one only when that is said, and vsce has no target', () => {
    expect(decide('universal', vsce('package --out x.vsix'))).toEqual({ ok: true, target: 'universal' });
    expect(decide('universal', vsce('package --target linux-x64'))).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/says universal/) as string,
    });
    expect(decide(undefined, vsce('package'))).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/target is not known/) as string,
    });
  });

  it('is none when the environment and vsce say different things', () => {
    expect(decide('linux-x64', vsce('package --target win32-x64'))).toMatchObject({
      ok: false,
      reason: 'CFC_VSCE_TARGET says linux-x64, and vsce was called with --target win32-x64.',
    });
    expect(decide('linux-x64', vsce('package'))).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/without --target/) as string,
    });
  });

  it('is none for several targets at once: one bin/ holds one cfc', () => {
    for (const line of [
      vsce('package --target linux-x64 darwin-arm64'),
      vsce('package -t linux-x64 -t darwin-arm64'),
    ]) {
      expect(decide(undefined, line)).toMatchObject({
        ok: false,
        reason: expect.stringMatching(/several targets \(linux-x64, darwin-arm64\)/) as string,
      });
      expect(decide('linux-x64', line).ok).toBe(false);
    }
  });

  it('is none for vsce publish, whatever it was given: what is published is a package that was built and looked at', () => {
    for (const line of [
      vsce('publish'),
      vsce('publish --target linux-x64'),
      vsce('publish patch -t linux-x64'),
    ]) {
      expect(decide(undefined, line)).toMatchObject({
        ok: false,
        reason: expect.stringMatching(/--packagePath/) as string,
      });
      expect(decide('linux-x64', line).ok).toBe(false);
    }
  });

  it('is none when nothing is known, and none that no package is built for', () => {
    expect(decide(undefined, undefined)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/target is not known/) as string,
    });
    expect(decide('linux-arm64', undefined)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/No package is built for the target 'linux-arm64'/) as string,
    });
    expect(decide(undefined, vsce('package --target constructor')).ok).toBe(false);
  });
});
