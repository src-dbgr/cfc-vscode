// @ts-check
/**
 * Builds the packages of the extension, one per platform, each with the cfc of that platform:
 *
 *   npm run package                            every pinned target, into dist/vsix/
 *   npm run package -- --target darwin-arm64   one of them
 *
 * It packages and nothing else: nothing is published from here.
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { parseArgs } from 'node:util';
import { hostTarget, installBundle, readPins, REPOSITORY_ROOT } from './lib/cfc-bundle.mjs';

const { values } = parseArgs({ options: { target: { type: 'string', short: 't', multiple: true } } });
const pins = await readPins();
const targets = values.target ?? Object.keys(pins.targets);
const manifest = JSON.parse(await fs.readFile(path.join(REPOSITORY_ROOT, 'package.json'), 'utf8'));
const output = path.join(REPOSITORY_ROOT, 'dist', 'vsix');
await fs.mkdir(output, { recursive: true });

const vsce = path.join(REPOSITORY_ROOT, 'node_modules', '@vscode', 'vsce', 'vsce');
for (const target of targets) {
  const file = path.join(output, `${manifest.name}-${target}-${manifest.version}.vsix`);
  execFileSync(process.execPath, [vsce, 'package', '--target', target, '--out', file], {
    cwd: REPOSITORY_ROOT,
    stdio: 'inherit',
    env: { ...process.env, CFC_VSCE_TARGET: target },
  });
  const { size } = await fs.stat(file);
  console.log(`${path.relative(REPOSITORY_ROOT, file)}: ${(size / 1024 / 1024).toFixed(2)} MiB`);
}

// bin/ is left as the tests and a debug session want it: with the cfc of this machine.
const host = hostTarget(pins);
if (host && targets.at(-1) !== host) await installBundle(pins, host);
