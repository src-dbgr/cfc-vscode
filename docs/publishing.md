# Publishing

What has to be done once, by a person with the accounts, and what a release is after that. A
release is published by a tag: `.github/workflows/release.yml` checks, packages and publishes the
version a tag `v<version>` names, to the Visual Studio Marketplace and as a GitHub release. Nothing
else publishes: `npm run package` only builds, and the build refuses to run under `vsce publish`
(see [What the build refuses](#what-the-build-refuses)).

Nothing secret is ever in this repository, and the Marketplace needs no token at all: it trusts the
workflow itself (Trusted Publishing, see [below](#2-the-publisher-on-the-visual-studio-marketplace-once)).
The extension is not on Open VSX yet (see [below](#3-the-namespace-on-open-vsx-once)). Until a
workflow does it, Open VSX is published by hand, with one token that lives in a password manager
and, for the minute it takes, in an environment variable of one shell:

| Variable   | What it holds                     | Read by |
| ---------- | --------------------------------- | ------- |
| `OVSX_PAT` | a token for the Open VSX Registry | `ovsx`  |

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
2. `package.json` says `"publisher": "src-dbgr"`. If the ID were ever another one, it would have
   to change there and in `EXTENSION_ID` of `src/ids.ts` (a test holds the two to each other), and
   in the badge and links of the README.
3. **Trusted Publishing** instead of a token: on the page of the publisher, add a policy for GitHub
   Actions with the owner `src-dbgr`, the repository `cfc-vscode` and the workflow `release.yml`,
   and no environment. From then on a run of that workflow, and nothing else, may publish for the
   publisher: the job asks GitHub for an OIDC token that says which repository and workflow it is,
   and `vsce publish --oidc` exchanges it at the Marketplace for a credential that ends with the
   run. There is no personal access token to create, to store or to renew. The policy names the
   file: a workflow that is renamed, or a publishing job that moves into another file, is refused
   until the policy says so too.

4. **A ruleset for the tags** of the repository (**Settings | Rules | Rulesets**, target: tags,
   pattern `v*`): restrict creating, updating and deleting to the owner. Whoever can push a tag
   `v*` can publish, so this is the control that counts. The workflow also refuses a tag whose
   commit is not on `main`, but that check is part of the tagged commit itself and holds only for
   a commit that still has it.

## 3. The namespace on Open VSX (once)

VS Code forks (VSCodium, Cursor, Windsurf, Theia, Gitpod) install from <https://open-vsx.org>, not
from the Marketplace.

**The extension is not on Open VSX yet.** 0.1.0 was published to the Visual Studio Marketplace
only, and the README names no other registry until that has changed. The first publication there
needs, in this order:

- the Eclipse Foundation's Publisher Agreement, signed (step 1 below);
- the namespace `src-dbgr` (steps 2 and 3);
- a first upload by hand, with a token ([A release](#4-a-release), step 4);
- the ownership of the namespace: the claim (an issue in
  [EclipseFdn/open-vsx.org](https://github.com/EclipseFdn/open-vsx.org/issues)) has to be granted.
  Only an owner of a namespace can register a trusted publisher; a contributor cannot;
- then a trusted publisher for the extension (owner `src-dbgr`, repository `cfc-vscode`, workflow
  `release.yml`), and a job in `release.yml` that publishes the packages that were built without
  a token, as the one for the Marketplace does. After that the token is revoked and step 4 of a
  release is no longer done by hand.

1. Sign in at <https://open-vsx.org> with GitHub. Publishing needs the Eclipse Foundation's
   Publisher Agreement: the profile page leads to it, and to the Eclipse account it is signed with.
2. **Settings | Access Tokens**: generate a token. It is shown once.
3. Create the namespace, which is the publisher ID of `package.json`:

   ```sh
   OVSX_PAT=… npx ovsx create-namespace <publisher>
   ```

   A namespace is unverified until its ownership is claimed (an issue in
   [EclipseFdn/open-vsx.org](https://github.com/EclipseFdn/open-vsx.org/issues)); an unverified one
   publishes all the same, with a note beside the extension. The claim is required for Trusted
   Publishing: a trusted publisher is registered by an owner of the namespace.

`ovsx` is no dependency of this repository; `npx ovsx` fetches it. Name a version
(`npx ovsx@<version>`) if you want the same one every time.

## 4. A release

1. **The version and the changelog**, on a branch. In `CHANGELOG.md`, rename `## [Unreleased]` to
   `## [<version>] - <date>` and put an empty `## [Unreleased]` above it. `package.json` has the
   version (`npm version <version> --no-git-tag-version` also updates the lock file). Commit, and
   merge into `main` once the build of the pull request is green. Whether a tag would be accepted
   can be asked beforehand; it prints the notes of the release, or says what is missing:

   ```sh
   node scripts/release-notes.mjs v<version>
   ```

2. **Try one**, in a VS Code that is not the one you work in: **Extensions: Install from VSIX…**
   with the package of your platform, from the artifact `vsix` of the build of that commit on
   `main`, or built here (`npm ci && npm run package`, into `dist/vsix/`). Copy a selection, save
   one, cancel a long run, copy the changed files. On Windows, cancel a save and look for a file
   left beside the target: that way of ending `cfc` runs nowhere but there.
3. **Tag** the commit on `main`, and push the tag:

   ```sh
   git tag v<version> && git push origin v<version>
   ```

   That starts `release.yml`, and each of its steps runs only when the one before it succeeded:
   1. The commit of the tag has to be on `main`, the tag has to be `v` and the version of
      `package.json`, and the changelog has to have a section for that version. Otherwise the run
      ends here, before anything is built.
   2. Everything `build.yml` does, which the release calls and does not copy: typecheck, lint, unit
      and integration tests on Linux, macOS and Windows, the integration tests in the oldest VS
      Code, then `npm run package` and the check that each package holds the `cfc` of its platform.
   3. `vsce publish --oidc --packagePath` uploads those very files to the Marketplace, without a
      token. The packages of the platforms and the universal one belong together: VS Code installs
      the one of its platform where there is one, and the universal one everywhere else.
   4. A GitHub release of the tag, with every package attached (the README points there for
      installing from a file) and the section of the changelog as its text.

   **A run that failed** is continued with **Re-run failed jobs**, never with **Re-run all
   jobs**: the jobs that are run again take the packages the first attempt built, and a package
   the Marketplace already has is passed over. Running all jobs would build the packages anew,
   and a platform that was uploaded before would keep the old file while the others get new ones.

   **A release tag is never moved, and never deleted and pushed again.** The Marketplace keeps
   what it has of a version and says nothing (that is what passing over means), so the tag, the
   GitHub release and the Marketplace would no longer be the same files. What is wrong with a
   release is mended by the next version.

4. **Open VSX**, by hand until the workflow does it too. Download the packages of the GitHub
   release into an empty directory, and publish all of them:

   ```sh
   export OVSX_PAT=…                     # from the password manager; this shell only
   for f in *.vsix; do npx ovsx publish "$f"; done
   unset OVSX_PAT
   ```

5. **Afterwards**: look at the page of the extension on the Marketplace (and on Open VSX, once it is there): the README, the
   changelog, the platforms that are listed.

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
