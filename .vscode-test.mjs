// @ts-check
/**
 * The tests that run inside VS Code (npm run test:integration): a VS Code of its own is downloaded
 * into .vscode-test/ and started with the extension from this directory, on workspaces that are
 * made here, outside of the repository. VSCODE_TEST_VERSION names another version than the latest
 * (the oldest the extension says it runs in is engines.vscode of package.json).
 */
import { defineConfig } from '@vscode/test-cli';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cfcit-')));
// The workspaces and the profile are gone with the run that made them.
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

/** A project that is a git repository with one commit, a changed file and a new one, where git is installed. */
function project() {
  const root = path.join(base, 'project');
  write(root, {
    'README.md': '# Project\n',
    'src/main.rs': 'fn main() {}\n',
    'src/sub/a.txt': 'alpha\n',
    'docs/guide.md': '# Guide\n',
    '.gitignore': '*.log\ntarget/\n',
    'debug.log': 'ignored\n',
    'target/debug/out.txt': 'build output\n',
  });
  try {
    const git = (/** @type {string[]} */ ...args) =>
      execFileSync(
        'git',
        ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args],
        { cwd: root, stdio: 'pipe' },
      );
    git('init', '-q', '-b', 'trunk');
    git('add', '.');
    git('commit', '-q', '-m', 'the first commit');
    git('checkout', '-q', '-b', 'work');
    write(root, { 'src/main.rs': 'fn main() { println!("changed"); }\n', 'src/new.rs': 'new\n' });
  } catch {
    // No git: the tests of the changed files skip themselves.
  }
  return root;
}

/** Two folders in one workspace; the second says of itself that its documents are XML. */
function multiRoot() {
  const frontend = path.join(base, 'frontend');
  const backend = path.join(base, 'backend');
  write(frontend, { 'src/app.ts': 'export const app = 1;\n', 'README.md': '# Frontend\n' });
  write(backend, {
    'src/main.rs': 'fn main() {}\n',
    '.vscode/settings.json': JSON.stringify({ 'cfcLlmContext.format': 'xml' }),
  });
  const workspace = path.join(base, 'two.code-workspace');
  fs.writeFileSync(workspace, JSON.stringify({ folders: [{ path: 'frontend' }, { path: 'backend' }] }));
  return workspace;
}

const shared = {
  version: process.env.VSCODE_TEST_VERSION || 'stable',
  mocha: { ui: /** @type {const} */ ('bdd'), timeout: 60_000 },
  // No other extension, and a profile of its own: nothing of the VS Code of whoever runs this is read or written.
  // (A short name: VS Code keeps a socket in there, and the path of a socket has a limit of some hundred characters.)
  launchArgs: ['--disable-extensions', '--user-data-dir', path.join(base, 'u')],
};

export default defineConfig([
  { ...shared, label: 'folder', files: 'out/test/integration/folder.test.cjs', workspaceFolder: project() },
  {
    ...shared,
    label: 'multi-root',
    files: 'out/test/integration/multiRoot.test.cjs',
    workspaceFolder: multiRoot(),
  },
]);
