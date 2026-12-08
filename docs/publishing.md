# Publishing

What has to be done once, by a person with the accounts, and what a release is after that. Nothing
in this repository publishes: there is no workflow that does, `npm run package` only builds, and
the build refuses to run under `vsce publish` (see [What the build refuses](#what-the-build-refuses)).
Nothing secret is ever in this repository: the two tokens live in a password manager and, for the
minute a release takes, in two environment variables of one shell.

| Variable   | What it holds                             | Read by |
| ---------- | ----------------------------------------- | ------- |
| `VSCE_PAT` | a token for the Visual Studio Marketplace | `vsce`  |
| `OVSX_PAT` | a token for the Open VSX Registry         | `ovsx`  |

## 1. The repository (once)

Create `src-dbgr/cfc-vscode` on GitHub, empty, and push:

```sh
git remote add origin git@github.com:src-dbgr/cfc-vscode.git
git push -u origin main
```

`package.json` and the README link to that address already (`repository`, `bugs`, `homepage`, and
every link of the README, which the Marketplace shows as it is: relative links would not work
there).

## 2. The publisher on the Visual Studio Marketplace (once)

1. Sign in at <https://marketplace.visualstudio.com/manage> with a Microsoft account and create a
   publisher. Its **ID** is what `publisher` in `package.json` has to be; it cannot be changed
   later, and the identifier of the extension is `<publisher>.cfc-llm-context` for good.
2. `package.json` says `"publisher": "src-dbgr"`. **That is a placeholder until the publisher
   exists.** If the ID you get is another one, change it there and in `EXTENSION_ID` of
   `src/ids.ts` (a test holds the two to each other), and in the badge and links you add to the
   README.
3. The token: in Azure DevOps (<https://dev.azure.com>, the same Microsoft account; an
   organization is created on the way if there is none), **User settings | Personal access
   tokens | New token**, with **Organization: All accessible organizations** and the scope
   **Marketplace: Manage** (under "Show all scopes"). It is shown once. A token has an end date:
   choose it, note it, and make a new one before a release that comes after it.

Check the token without publishing anything:

```sh
VSCE_PAT=… npx vsce verify-pat <publisher>
```

## 3. The namespace on Open VSX (once)

VS Code forks (VSCodium, Cursor, Windsurf, Theia, Gitpod) install from <https://open-vsx.org>, not
from the Marketplace.

1. Sign in at <https://open-vsx.org> with GitHub. Publishing needs the Eclipse Foundation's
   Publisher Agreement: the profile page leads to it, and to the Eclipse account it is signed with.
2. **Settings | Access Tokens**: generate a token. It is shown once.
3. Create the namespace, which is the publisher ID of `package.json`:

   ```sh
   OVSX_PAT=… npx ovsx create-namespace <publisher>
   ```

   A namespace is unverified until its ownership is claimed (an issue in
   [EclipseFdn/open-vsx.org](https://github.com/EclipseFdn/open-vsx.org/issues)); an unverified one
   publishes all the same, with a note beside the extension.

`ovsx` is no dependency of this repository; `npx ovsx` fetches it. Name a version
(`npx ovsx@<version>`) if you want the same one every time.

## 4. A release

1. **The version and the changelog.** In `CHANGELOG.md`, rename `## [Unreleased]` to
   `## [<version>] - <date>` and put an empty `## [Unreleased]` above it. `package.json` has the
   version (`npm version <version> --no-git-tag-version` also updates the lock file). Commit.
2. **Check and build**, from a clean checkout of that commit:

   ```sh
   git status --short        # nothing
   npm ci
   npm run check             # typecheck, lint, unit tests, integration tests in VS Code
   npm run package           # dist/vsix/: one package per platform, and the universal one
   ```

   Every `cfc` archive is verified against the SHA-256 of `cfc-binaries.json` on the way; a
   package of a platform holds `extension/bin/cfc` (or `cfc.exe`) with the executable bit, the
   universal one holds no `bin/`:

   ```sh
   for f in dist/vsix/*.vsix; do echo "$f"; unzip -Z "$f" | grep -E 'bin/|extension\.js'; done
   ```

3. **Try one**, in a VS Code that is not the one you work in: **Extensions: Install from VSIX…**
   with the package of your platform. Copy a selection, save one, cancel a long run, copy the
   changed files. On Windows, cancel a save and look for a file left beside the target: that way
   of ending `cfc` runs nowhere but there.
4. **Tag**: `git tag v<version> && git push origin main v<version>`.
5. **Publish the files that were built and tried**, all of one version, to both registries:

   ```sh
   export VSCE_PAT=…  OVSX_PAT=…        # from the password manager; this shell only
   npx vsce publish --packagePath dist/vsix/*.vsix
   for f in dist/vsix/*.vsix; do npx ovsx publish "$f"; done
   unset VSCE_PAT OVSX_PAT
   ```

   `--packagePath` uploads the files as they are: nothing is built again. The packages of the
   platforms and the universal one belong together: VS Code installs the one of its platform where
   there is one, and the universal one everywhere else. Publish all of them, or a platform falls
   back to the package without a `cfc`.

6. **Afterwards**: attach the files of `dist/vsix/` to a GitHub release of the tag (the README
   points there for installing from a file), and look at the page of the extension on both
   registries: the README, the changelog, the platforms that are listed.

A version that was published cannot be published again, on either registry: what is wrong with a
release is mended by the next version.

## What the build refuses

`vsce` runs `vscode:prepublish` before it collects the files of a package, and does not tell that
script which platform it packages. The script (`scripts/prepublish.mjs`, the rules are in
`scripts/lib/vsce-target.mjs` and have tests) puts the `cfc` of exactly one target into `bin/`, and
does nothing where it is not certain which:

- **`vsce publish` without `--packagePath`** would build and upload in one step, a package nobody
  has looked at. The script refuses to build for it. (With `--packagePath` vsce does not run the
  script at all.)
- **Several targets at once** (`vsce package --target a b`): `vsce` would run the script once and
  make every package of that one `bin/`. Refused; `npm run package` builds them one by one.
- **A target that is not known**: `npm run package` names it in `CFC_VSCE_TARGET`; for a `vsce`
  that was called by hand it is read from its command line, which is possible on macOS and Linux.
  Where neither is to be had, and where the two say different things, nothing is packaged.
- **The universal package** is built only when that is said (`npm run package -- --target
universal`): a `vsce package` without a target is taken for a target that was forgotten.

## Bundling another `cfc`

Change the version and every checksum in `cfc-binaries.json` (from `SHA256SUMS` of the release),
and nothing else. `npm run check` then runs the tests against that `cfc`; if the release changed a
license text, the build says so (see [`licenses/README.md`](../licenses/README.md)). If the new
`cfc` can do something the extension is to use, that is a change of the code: a name in
`client/model/capabilities.ts`, an option in `client/args/arguments.ts`.
