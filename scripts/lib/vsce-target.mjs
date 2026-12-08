// @ts-check
/**
 * Which package `vscode:prepublish` builds for.
 *
 * vsce does not tell its prepublish script the target. `npm run package` says it in
 * CFC_VSCE_TARGET; for a `vsce package --target <target>` that was typed by hand it is read from
 * the command line of that vsce. Whatever is not certain is refused: a package with the cfc of
 * another platform would install and then fail to run.
 */
import { execFileSync } from 'node:child_process';

/**
 * @typedef {{ ok: true, target: string } | { ok: false, reason: string }} Decision
 */

/**
 * What a command line of vsce says about the package it builds.
 *
 * @param {string} commandLine the command line of a process, as `ps` prints it
 * @returns {{ vsce: false } | { vsce: true, verb: 'package' | 'publish', targets: string[] }}
 */
export function readVsceCommandLine(commandLine) {
  const words = commandLine.trim().split(/\s+/);
  const program = words.findIndex((word) => /(^|[\\/])vsce(\.js|\.cmd)?$/.test(word));
  if (program < 0) return { vsce: false };
  const verb = words.slice(program + 1).find((word) => !word.startsWith('-'));
  if (verb !== 'package' && verb !== 'publish') return { vsce: false };
  /** @type {string[]} */
  const targets = [];
  for (let index = program + 1; index < words.length; index++) {
    const word = words[index] ?? '';
    const inline = /^(?:--target|-t)=(.*)$/.exec(word);
    if (inline) targets.push(inline[1] ?? '');
    else if (word === '--target' || word === '-t') {
      // vsce takes several targets after one option: every word up to the next option.
      while (index + 1 < words.length && !(words[index + 1] ?? '').startsWith('-'))
        targets.push(words[++index] ?? '');
    }
  }
  return { vsce: true, verb, targets };
}

/**
 * Decides the target from what the environment says and what the vsce that runs the script was
 * called with.
 *
 * @param {{ fromEnvironment?: string, commandLine?: string, known: readonly string[] }} input
 *   `commandLine`: that of the vsce above this process, if one was found;
 *   `known`: the targets a package can be built for
 * @returns {Decision}
 */
export function decideTarget({ fromEnvironment, commandLine, known }) {
  const vsce =
    commandLine === undefined ? { vsce: /** @type {const} */ (false) } : readVsceCommandLine(commandLine);
  const wanted = fromEnvironment || undefined;
  if (vsce.vsce) {
    if (vsce.verb === 'publish') {
      return {
        ok: false,
        reason:
          'Not built for "vsce publish": that would build and upload in one step, a package nobody has looked at.\n' +
          'Build the packages (npm run package), check them, and publish those: vsce publish --packagePath <files>.',
      };
    }
    if (vsce.targets.length > 1) {
      return {
        ok: false,
        reason: `vsce was given several targets (${vsce.targets.join(', ')}), and one bin/ holds one cfc. Run  npm run package  instead: it builds them one by one.`,
      };
    }
    const typed = vsce.targets[0];
    if (wanted !== undefined && typed !== undefined && typed !== wanted) {
      return {
        ok: false,
        reason: `CFC_VSCE_TARGET says ${wanted}, and vsce was called with --target ${typed}.`,
      };
    }
    // The universal package is the one vsce builds without a target.
    if (wanted !== undefined && wanted !== 'universal' && typed === undefined) {
      return { ok: false, reason: `CFC_VSCE_TARGET says ${wanted}, and vsce was called without --target.` };
    }
    if (wanted === 'universal' && typed !== undefined) {
      return {
        ok: false,
        reason: `CFC_VSCE_TARGET says universal, and vsce was called with --target ${typed}.`,
      };
    }
  }
  const target = wanted ?? (vsce.vsce ? vsce.targets[0] : undefined);
  if (target === undefined) {
    return {
      ok: false,
      reason:
        'The target is not known. A package of this extension is one of a platform, as it holds the cfc of that\n' +
        `platform, or the universal one without a cfc. Run  npm run package -- --target <target>  (${known.join(', ')}),\n` +
        'or  npm run package  for all of them.',
    };
  }
  if (!known.includes(target)) {
    return {
      ok: false,
      reason: `No package is built for the target '${target}'. Known: ${known.join(', ')}`,
    };
  }
  return { ok: true, target };
}

/**
 * The command line of the vsce that started this process, if there is one among the processes
 * above it. Unix only: on Windows there is no `ps`, and the target has to be in CFC_VSCE_TARGET.
 *
 * @returns {string | undefined}
 */
export function vsceCommandLineAbove() {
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
    if (readVsceCommandLine(command).vsce) return command;
    pid = Number(match[1]);
  }
  return undefined;
}
