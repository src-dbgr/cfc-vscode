// @ts-check
/**
 * Bundles the extension into dist/extension.js (one file, no dependency at run time), and with
 * --tests the tests that run inside VS Code into out/.
 */
import * as esbuild from 'esbuild';
import * as fs from 'node:fs/promises';

const production = process.argv.includes('--production');
const tests = process.argv.includes('--tests');

/** @type {import('esbuild').BuildOptions} */
const shared = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  // The Node of the oldest VS Code the extension runs in (engines.vscode in package.json).
  target: 'node22',
  logLevel: 'info',
};

if (tests) {
  await fs.rm('out', { recursive: true, force: true });
  const entryPoints = [];
  for await (const file of fs.glob('test/integration/**/*.{test,runner}.ts')) entryPoints.push(file);
  await esbuild.build({
    ...shared,
    entryPoints,
    outdir: 'out/test/integration',
    outbase: 'test/integration',
    outExtension: { '.js': '.cjs' },
    external: ['vscode', 'mocha'],
    sourcemap: 'inline',
  });
} else {
  await esbuild.build({
    ...shared,
    entryPoints: ['src/extension.ts'],
    outfile: 'dist/extension.js',
    external: ['vscode'],
    minify: production,
    sourcemap: !production,
    legalComments: 'none',
  });
}
