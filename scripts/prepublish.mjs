// @ts-check
/**
 * `vscode:prepublish`: what `vsce package` runs before it collects the files. It puts the cfc of
 * the target into bin/ (for the universal package: empties bin/) and builds the bundle. Which
 * target that is, and when nothing is built, is decided in scripts/lib/vsce-target.mjs.
 */
import { execFileSync } from 'node:child_process';
import { installBundle, readPins, removeBundle, REPOSITORY_ROOT, UNIVERSAL } from './lib/cfc-bundle.mjs';
import { decideTarget, vsceCommandLineAbove } from './lib/vsce-target.mjs';

const pins = await readPins();
const decision = decideTarget({
  fromEnvironment: process.env.CFC_VSCE_TARGET,
  commandLine: vsceCommandLineAbove(),
  known: [...Object.keys(pins.targets), UNIVERSAL],
});
if (!decision.ok) {
  console.error(`Not packaged: ${decision.reason}`);
  process.exit(1);
}
if (decision.target === UNIVERSAL) {
  await removeBundle();
  console.log('bin/ is empty: the universal package holds no cfc');
} else {
  const bundle = await installBundle(pins, decision.target);
  console.log(
    `bin/${bundle.executable}: cfc ${bundle.version} for ${bundle.target}, SHA-256 of its archive verified`,
  );
}
execFileSync(process.execPath, ['esbuild.mjs', '--production'], { cwd: REPOSITORY_ROOT, stdio: 'inherit' });
