import * as fs from 'node:fs/promises';
import * as path from 'node:path';

const SUFFIX = '.tmp';

/**
 * Tidies up after a cfc that could not, while it wrote an output file. A cfc that is cancelled
 * removes its temporary file itself; one that is killed (which is the only way to end one on
 * Windows), or dies, cannot. The name of that file is documented (`.<name>.<pid>.<n>.tmp` beside
 * the output file), and with the process id it is known to be the file of that very process, which
 * no longer exists. (For an output name beyond 200 bytes cfc shortens the name; such a leftover is
 * not found and stays, hidden and harmless.)
 */
export async function removeLeftovers(outputFile: string, pid: number): Promise<void> {
  const directory = path.dirname(path.resolve(outputFile));
  const prefix = `.${path.basename(outputFile)}.${pid}.`;
  try {
    for (const name of await fs.readdir(directory)) {
      if (isTemporaryFile(name, prefix)) await fs.rm(path.join(directory, name), { force: true });
    }
  } catch {
    // Nothing to be done about it: the file is hidden and never mistaken for the document.
  }
}

function isTemporaryFile(name: string, prefix: string): boolean {
  if (!name.startsWith(prefix) || !name.endsWith(SUFFIX)) return false;
  return /^\d+$/.test(name.slice(prefix.length, name.length - SUFFIX.length));
}
