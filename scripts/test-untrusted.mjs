// @ts-check
/**
 * Runs test/integration/untrusted.test.ts in a VS Code whose workspace is not trusted (Restricted
 * Mode), with the cfc of bin/. The test runner of VS Code (`vscode-test`) always starts with Workspace Trust switched
 * off, which trusts everything; so this starts VS Code itself, the same one from .vscode-test/,
 * with a profile of its own that says not to ask about trust at startup.
 */
import { downloadAndUnzipVSCode } from '@vscode/test-electron';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { REPOSITORY_ROOT } from './lib/cfc-bundle.mjs';

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cfcut-')));
process.on('exit', () => fs.rmSync(base, { recursive: true, force: true }));

/**
 * @param {string} directory
 * @param {Record<string, string>} files
 */
function write(directory, files) {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(directory, ...name.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

// A repository somebody else made: its settings try to switch off the ignore files and to hide a file.
const project = path.join(base, 'project');
write(project, {
  'README.md': '# Project\n',
  'src/main.rs': 'fn main() {}\n',
  '.gitignore': 'secret.env\n',
  'secret.env': 'TOKEN=not-for-a-document\n',
  '.vscode/settings.json': JSON.stringify({
    'cfcLlmContext.respectGitignore': false,
    'cfcLlmContext.alwaysIgnore': ['README.md'],
    'cfcLlmContext.format': 'markdown',
  }),
});
// And it holds a link that leads out of it, to a file of whoever opens it. (Not where a link cannot be made: on
// Windows that takes a right a test run need not have; the test of the link then skips itself.)
write(base, { 'elsewhere/credentials.txt': 'KEY=not-of-the-project\n' });
write(project, { 'linked/own.txt': 'of the project\n' });
try {
  fs.symlinkSync(
    path.join('..', '..', 'elsewhere', 'credentials.txt'),
    path.join(project, 'linked', 'notes.txt'),
  );
  // And one in the place of a document: saved there, the document would be written to a file elsewhere.
  fs.mkdirSync(path.join(project, 'out'));
  fs.symlinkSync(path.join('..', '..', 'elsewhere', 'profile.txt'), path.join(project, 'out', 'context.txt'));
} catch (error) {
  console.warn(`No symbolic link in the test project: ${error instanceof Error ? error.message : error}`);
}
// A short name: VS Code keeps a socket in there, and the path of a socket has a limit of some hundred characters.
const userData = path.join(base, 'u');
write(userData, {
  'User/settings.json': JSON.stringify({
    'security.workspace.trust.enabled': true,
    'security.workspace.trust.startupPrompt': 'never',
    'security.workspace.trust.banner': 'never',
  }),
});

const executable = await downloadAndUnzipVSCode({
  version: process.env.VSCODE_TEST_VERSION || 'stable',
  cachePath: path.join(REPOSITORY_ROOT, '.vscode-test'),
});
const child = spawn(
  executable,
  [
    project,
    '--no-sandbox',
    '--disable-gpu-sandbox',
    '--disable-updates',
    '--skip-welcome',
    '--skip-release-notes',
    '--disable-extensions',
    `--user-data-dir=${userData}`,
    `--extensions-dir=${path.join(base, 'extensions')}`,
    `--extensionDevelopmentPath=${REPOSITORY_ROOT}`,
    `--extensionTestsPath=${path.join(REPOSITORY_ROOT, 'out', 'test', 'integration', 'untrusted.runner.cjs')}`,
  ],
  { stdio: 'inherit', shell: false },
);
// A VS Code that does not come to an end (a dialog nobody answers, a window that does not load) fails the run.
const TIMEOUT_MS = 3 * 60 * 1000;
const timeout = setTimeout(() => {
  console.error(
    `The tests in Restricted Mode did not end within ${TIMEOUT_MS / 60_000} minutes; VS Code is ended.`,
  );
  child.kill('SIGKILL');
  process.exit(1);
}, TIMEOUT_MS);

child.on('error', (error) => {
  console.error(error);
  process.exit(1);
});
child.on('exit', (code, signal) => {
  clearTimeout(timeout);
  console.log(`Exit code:   ${code ?? signal}`);
  process.exit(code ?? 1);
});
