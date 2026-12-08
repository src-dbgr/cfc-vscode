import Mocha from 'mocha';
import * as path from 'node:path';

/** What VS Code calls for `--extensionTestsPath`: runs the tests of a workspace that is not trusted. */
export function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'bdd', timeout: 60_000, color: true });
  mocha.addFile(path.join(__dirname, 'untrusted.test.cjs'));
  return new Promise((resolve, reject) => {
    mocha.run((failures) => {
      if (failures > 0) reject(new Error(`${failures} tests failed.`));
      else resolve();
    });
  });
}
