// @ts-check
/**
 * `vscode:prepublish`: what `vsce package --target <target>` runs before it collects the files.
 * It builds the bundle and puts the cfc of that target into bin/.
 *
 * vsce does not tell its prepublish script which target it packages. `npm run package` says so in
 * CFC_VSCE_TARGET; for a `vsce package --target <target>` that was typed by hand, the target is
 * read from the command line of that vsce (the process that started this one). Where neither can
 * be had, nothing is packaged: a package with the cfc of another platform would install and then
 * fail to run.
 */
import { execFileSync } from 'node:child_process';
import { installBundle, readPins, REPOSITORY_ROOT } from './lib/cfc-bundle.mjs';

/** @returns {string | undefined} */
function targetOfTheVsceThatRunsThis() {
  if (process.platform === 'win32') return undefined;
  let pid = process.ppid;
  for (let depth = 0; depth < 8 && pid > 1; depth++) {
    let line;
    try {
      line = execFileSync('ps', ['-o', 'ppid=,command=', '-p', String(pid)], { encoding: 'utf8' }).trim();
    } catch {
      return undefined;
    }
    const match = /^(\d+)\s+(.*)$/s.exec(line);
    if (!match) return undefined;
    const command = match[2] ?? '';
    if (/\bvsce\b/.test(command) && /\s(package|publish)(\s|$)/.test(command)) {
      return /\s(?:--target|-t)[=\s]+(\S+)/.exec(command)?.[1];
    }
    pid = Number(match[1]);
  }
  return undefined;
}

const pins = await readPins();
const target = process.env.CFC_VSCE_TARGET || targetOfTheVsceThatRunsThis();
if (!target) {
  console.error(
    'Not packaged: the target is not known. A package of this extension is one of a platform, as it holds\n' +
      `the cfc of that platform. Run  npm run package -- --target <target>  (${Object.keys(pins.targets).join(', ')}),\n` +
      'or  npm run package  for all of them.',
  );
  process.exit(1);
}
const bundle = await installBundle(pins, target);
console.log(
  `bin/${bundle.executable}: cfc ${bundle.version} for ${bundle.target}, SHA-256 of its archive verified`,
);
execFileSync(process.execPath, ['esbuild.mjs', '--production'], { cwd: REPOSITORY_ROOT, stdio: 'inherit' });
