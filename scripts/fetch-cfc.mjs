// @ts-check
/**
 * Puts the pinned cfc of one target into bin/, verified against its SHA-256.
 *
 *   node scripts/fetch-cfc.mjs                    the target of this machine (for running and testing)
 *   node scripts/fetch-cfc.mjs --target win32-x64 another one (for packaging)
 */
import { parseArgs } from 'node:util';
import { hostTarget, installBundle, installedBundle, readPins } from './lib/cfc-bundle.mjs';

const { values } = parseArgs({ options: { target: { type: 'string', short: 't' } } });
const pins = await readPins();
const target = values.target ?? hostTarget(pins);
if (!target) {
  console.error(
    `No cfc is pinned for ${process.platform}-${process.arch}. The tests that need one are skipped, ` +
      'unless CFC_TEST_BINARY names a cfc.',
  );
  process.exit(0);
}
const present = await installedBundle();
if (present && present.target === target && present.version === pins.version && !values.target) {
  console.log(`bin/ holds cfc ${present.version} for ${present.target}`);
} else {
  const bundle = await installBundle(pins, target);
  console.log(
    `bin/${bundle.executable}: cfc ${bundle.version} for ${bundle.target}, SHA-256 of its archive verified`,
  );
}
