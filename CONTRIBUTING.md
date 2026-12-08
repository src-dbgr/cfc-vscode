# Contributing

Thank you for helping with CFC LLM Context for VS Code. This file says how to build, test and
propose a change. Why the code is laid out as it is, is in
[`docs/architecture.md`](docs/architecture.md); read its "Layers" before a larger change.

The extension runs [`cfc`](https://github.com/src-dbgr/context-file-concat) and implements none of
its logic. Which files are taken, how they are decoded and what a document looks like is `cfc`'s:
a bug or a wish there belongs in
[its issues](https://github.com/src-dbgr/context-file-concat/issues).

A bug, a wish or a question about the extension starts at the
[issue chooser](https://github.com/src-dbgr/cfc-vscode/issues/new/choose), which has a form for
each. A vulnerability is reported in private, see [`SECURITY.md`](SECURITY.md).

## Setup

Needs Node 22.13 or newer (`.nvmrc` names the major version), git, and for the first build a
network connection: the build downloads the pinned `cfc` archive, and the integration tests the VS
Code they run in.

```bash
git clone https://github.com/src-dbgr/cfc-vscode.git
cd cfc-vscode
npm ci
```

## Build, test, lint

| Command                    | What it does                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------ |
| `npm run fetch-cfc`        | Puts the pinned `cfc` of this machine into `bin/` (never committed), SHA-256 checked |
| `npm run build:dev`        | `fetch-cfc`, then the bundle `dist/extension.js` with source maps                    |
| `npm run build`            | The production bundle                                                                |
| `npm run typecheck`        | `tsc --noEmit`                                                                       |
| `npm run lint`             | ESLint and `prettier --check`                                                        |
| `npm run format`           | `prettier --write`                                                                   |
| `npm run test:unit`        | The unit tests (vitest, plain Node), also those against the real `cfc` of `bin/`     |
| `npm run test:integration` | The tests inside a VS Code of their own, then a run in Restricted Mode               |
| `npm run test`             | `fetch-cfc`, the unit tests and the integration tests                                |
| `npm run check`            | Typecheck, lint and `test`: what CI runs on Linux, macOS and Windows                 |

Run `npm run check` before you open a pull request. The integration tests open VS Code windows; on
Linux without a display, run them as `xvfb-run -a npm run check`. They never write your clipboard.

CI also runs the integration tests in the oldest VS Code the extension supports. To do the same,
set `VSCODE_TEST_VERSION` to the version of `engines.vscode` in `package.json`, after
`npm run fetch-cfc`:

```bash
npm run fetch-cfc
VSCODE_TEST_VERSION="$(node -p "require('./package.json').engines.vscode.replace(/^\^/, '')")" npm run test:integration
```

What each kind of test covers is listed in
[`docs/architecture.md`](docs/architecture.md#building-and-testing). A change of behavior comes
with a test; a text the user sees, a setting or a supported version is also checked against
`package.json`, `package.nls.json` and the README by `test/unit/manifest.test.ts`.

## Running the extension

Open the repository in VS Code and press **F5** ("Run Extension"). It runs `npm run build:dev`
first and opens a second window with the extension loaded from the sources.

## Packaging

```bash
npm run package -- --target darwin-arm64    # dist/vsix/cfc-llm-context-darwin-arm64-<version>.vsix
npm run package -- --target universal       # the package without a cfc
npm run package                             # every platform, and the universal package
```

This only builds packages; nothing is published. A package holds only what `.vscodeignore` lets in (the bundle,
`bin/`, the icon, the texts of the manifest, README, changelog and license); a new file in the
repository is left out unless it is named there. The README is also the page of the extension on
the Marketplace, so its links are absolute.

Releases are built and published by CI from a version tag. Please do not change the version of
`package.json` in a pull request.

## The bundled `cfc`

The version of `cfc` that is bundled, and the checksum of each archive, are in
[`cfc-binaries.json`](cfc-binaries.json) and nowhere else. To bundle another release, change the
version and every checksum there (from `SHA256SUMS` of the release), and nothing else; the build,
the extension and the tests read the rest from it. `npm run check` then runs the tests against that
`cfc`; if the release changed a license text, the build says so (see
[`licenses/README.md`](licenses/README.md)). If the new `cfc` can do something the extension is to
use, that is a change of the code: a name in `src/client/model/capabilities.ts`, an option in
`src/client/args/arguments.ts`.

## Commits

As in `git log`: a type (`feat`, `fix`, `docs`, `test`, `build`, `ci`, `release`), an optional
scope, and a subject in lower case that says what is true after the commit, not what was done:

```text
fix: a document that cfc refuses to write is said to be not written
ci: a release is refused for a tag whose commit is not on main
build: the bundled cfc is 0.9.0
```

One concern per commit. What a user notices goes into `CHANGELOG.md` under `[Unreleased]`.

## Pull requests

1. Open an issue first for anything larger than a fix, so the direction is agreed on before the
   work.
2. Branch from `main` (`feat/…`, `fix/…`, `docs/…`).
3. Keep `npm run check` green; update the README, `docs/` and `CHANGELOG.md` where the change
   shows.
4. Open the pull request against `main` and fill in the template. The workflow "Build" checks it
   on Linux, macOS and Windows, in the oldest supported VS Code, and builds the packages.

By contributing you agree that your contribution is licensed under the [MIT license](LICENSE).
