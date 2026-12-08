# Architecture

The extension is a front end of `cfc`: it runs the command-line tool as a process and shows what
comes back. It implements none of `cfc`'s logic. What it adds is what an editor adds: a selection,
progress, cancellation, the clipboard, notifications, settings. It is the counterpart of
[cfc-intellij](https://github.com/src-dbgr/cfc-intellij) and follows the same rules, in TypeScript.

## Layers

Everything is below `src/`. Every module (a directory) has a rank, and a file imports from its own
module and from modules of a **lower** rank only; modules of one rank do not know each other. So
there is no cycle. `test/unit/layering.test.ts` reads every source file and fails on an import
upwards or sideways; the list below is the list of that test. The same test holds the client and
the use cases free of the editor: only `ui`, `commands` and `extension.ts` import `vscode`, so
everything below them runs, and is tested, in plain Node.

| Rank | Module           | Responsibility                                                                                                                                                        |
| ---- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | (root)           | `ids.ts` (the identifiers shared with `package.json`), `texts.ts` (every text said at run time).                                                                      |
| 1    | `client/model`   | The typed world: options and commands (what is asked), the results, the error kinds, the exceptions, `BinaryProblem`, `CfcCapabilities`. Plain data.                  |
| 2    | `client/args`    | `argumentsOf`: a command becomes arguments and standard input. The only place that knows option names.                                                                |
| 2    | `client/json`    | `parseOutput`, `parseProgressLine`: standard output and the progress lines become the model. The only place that knows field names.                                   |
| 3    | `client/process` | `ProcessRunner` (the seam to the operating system) and `NodeProcessRunner`, its implementation with `child_process.spawn`. The only place that starts a process.      |
| 4    | `client/exec`    | `CfcExecutor`: one command on one executable (arguments, process, decoding, limits, failures), and tidying up after a cfc that was killed.                            |
| 5    | `client/binary`  | Which executable: the bundle as the build describes it, the custom path or the bundle, `cfc version --json`, and a cache of the answer.                               |
| 6    | `client`         | `CfcClient`: the commands on the verified binary.                                                                                                                     |
| 7    | `context`        | `ContextScopes` (a selection becomes a root and relative paths), `ContextGenerator` (estimate, render, save), `BaseBranch` (the branch that is suggested). No editor. |
| 8    | `settings`       | The settings, typed, and how a configuration is read into them.                                                                                                       |
| 9    | `presentation`   | The one mapping from model values to texts: sizes, skip reasons, failures, the summary of a run.                                                                      |
| 10   | `notification`   | `CfcNotifier` (what a run did or why it did not), and the interfaces through which it shows a message and asks for a dialog.                                          |
| 11   | `services`       | `LlmContextService` (the use cases: copy, save, one run at a time), `ContextRequestResolver`, and the interfaces for progress, clipboard and workspace.               |
| 12   | `ui`             | VS Code behind those interfaces: messages, dialogs, progress, clipboard, configuration.                                                                               |
| 13   | `commands`       | The four commands: what they act on, and what they ask the service for.                                                                                               |

`extension.ts` is the composition root: `activate` puts the parts together and registers the
commands. Nothing runs there. The extension is activated by its first command (VS Code derives the
activation from the contributed commands; `activationEvents` is empty), and `cfc` is asked what it
is by the first run, inside its progress.

Two places invert a dependency instead of pointing upwards: the notifier knows `Messages` and
`UserPrompts`, interfaces of its own module, and the service knows `ProgressRunner`, `Clipboard`
and `Workspace`; `ui` implements them. That is also what the tests replace.

## Single sources of truth

- **Option names** are in `client/args/arguments.ts`, **JSON fields and events** in
  `client/json/json.ts`, **error kinds, skip reasons and warning kinds** in `client/model`, each as
  one list. A test looks for some of these names in every other source file and fails if it finds one.
- **Texts.** What the extension says at run time is in `texts.ts`, and values are worded in
  `presentation` only. What VS Code shows before the extension is loaded (command titles, setting
  descriptions) is in `package.nls.json`; a test holds `package.json` and it to each other.
- **Identifiers.** Commands and settings are named in `ids.ts`; a test compares them, their scopes
  and their defaults with `package.json`.
- **The bundle.** `cfc-binaries.json` pins the version and, per platform, the archive and its
  SHA-256. The build downloads by it and writes `bin/cfc-bundle.json`; the extension reads that and
  has no version and no list of targets of its own. Raising the bundled version changes that one
  file.
- **What a `cfc` can do.** `CfcCapabilities` reads the `features` of `cfc version --json`; nothing
  else looks at the name of a feature, and nothing decides by a version number.

## Decisions

### What a `cfc` has to be

A `cfc` is used if it writes schema version 1 and names the features every run relies on:
`files_from`, `progress`, `include_document`, and `directories_in_files`, `tree_selection`,
`ignore_files_above`. The last three came with cfc 0.7.0, which makes that the oldest `cfc` the
extension runs. The JetBrains plugin has fallbacks for 0.6.0 (it was released with it); this
extension has none, on purpose: the bundled `cfc` is newer, and each fallback is a piece of
`cfc`'s logic rebuilt in the front end (choosing the repository as the root, expanding folders with
a plan).

`changed` and `token_budget` (cfc 0.8.0) and `keep_to_project` (cfc 0.9.0, see
[Links out of the project](#links-out-of-the-project)) are asked for where they are used. They have no fallback
either: the extension neither asks git what has changed nor counts tokens to choose files. With a
`cfc` of the user's own that lacks the first two, the commands on changed files say so, with the
version in use and the way to the settings, and a token budget is not applied, which the
notification of the run says; one that lacks the third is not run in a workspace that is not
trusted.

### The root of a run

The root decides what `cfc` scans and what the paths of a document begin with. Which ignore files
apply it does not decide: `cfc` applies those above its root, up to the root of the repository,
itself. `ContextScopes` chooses the root per selected item:

| The item is …                                             | Root                                   |
| --------------------------------------------------------- | -------------------------------------- |
| in a workspace folder, and in a repository at or below it | the repository                         |
| in a workspace folder otherwise                           | the workspace folder (the outermost)   |
| outside of the workspace                                  | its repository, else its own directory |

- **The upper bound.** A repository that is, or holds, the home directory (dotfiles kept in git)
  is never taken as a root: a run from there would walk the home directory. The two are compared
  as the directories they are, links resolved.
- **A selection has one root.** A selection whose parts have different roots (two workspace
  folders, a folder and a nested clone) is refused, and the message names the roots. Running once
  per root and joining the documents was not done: one document has one tree, one header and one
  token count.
- **The changed files are those of the root, not of the selection** (`ofRootOf`): "what have I
  changed" means the work at hand, wherever in it the file is that was clicked.

### Selections

The selection is never arguments: it is written NUL-terminated to standard input
(`--files-from=- --null`), so a selection of any size and with any file name fits. Files and
folders are named alike, in one run; a folder stands for the files the scan lists below it, and
one the scan does not list comes back as `ignored`. A selection gets `--tree=selection`. Options
with a value are written `--name=value`, and the root follows `--`.

A document without the content of any file is not produced (`NothingToEmbedError`): a copy checks
the result before it touches the clipboard, and takes a result without a document for no answer; a save over an existing file makes the run without writing first (without the output file, which the run that writes leaves out as well), which tells how many files the document would hold the content of (a plan cannot: a named file that is binary or unreadable
is a marker, and that shows when it is read), and a save to a new file removes a document that
turned out to hold no file. A document of the changed
files is worth having without a file (its list of changes and its diff say what changed); for it
"nothing" is a run that lists no file at all.

### No shell, and what comes from a workspace

- `NodeProcessRunner` calls `spawn(executable, args, { shell: false })`; a lint rule forbids
  `exec`, and a test that this is the one file that starts a process.
- A revision that begins with `-` is refused by the input box and again by `cfc`; it is the value
  of `--since=` either way.
- Settings are typed before they are used (`settingsFrom`): a value of another type than declared
  is the default, never an argument.
- `cfcLlmContext.cfcPath` has the scope `machine`: no workspace sets the program that is run.
- **Workspace Trust** is `limited`. For `--changed`, `cfc` runs git, and git runs the filters the
  repository configures. So the two commands on changed files have `enablement:
isWorkspaceTrusted`, a call that arrives all the same is answered with a message before anything
  is read, and `LlmContextService` makes no run with `changed` in a workspace that is not trusted,
  whoever asks. Every other run starts no program but `cfc`. `respectGitignore` and `alwaysIgnore`
  are `restrictedConfigurations`: an untrusted workspace cannot widen what a document holds.
- `BaseBranch` reads the files of a repository as somebody else's: regular files only and no link
  (also not one that replaced the file after it was looked at: `O_NOFOLLOW`), without waiting for a
  FIFO (`O_NONBLOCK`), a bounded part of each (a first line within 4 KiB, `packed-refs` up to
  32 MiB), a name only if `git check-ref-format` would take it and it shows as what it is, and
  500 ms for all of it.

### Cancellation

The progress notification is cancellable; its token aborts an `AbortSignal` that reaches the
process runner. The runner ends the process and **waits for it** before the cancellation is
reported, so that when the progress is gone, so is `cfc`. Unloading the extension aborts the same
way.

- **On Unix** the process is sent SIGTERM, which `cfc` answers by ending cleanly with exit code
  130: no partial output, no temporary file. `cfc` is started as the leader of its own process
  group; one that has not ended after ten seconds is killed together with the group (the git it
  may have started).
- **On Windows** what cancels a `cfc` is a console event (Ctrl-C, Ctrl-Break), and Node can send
  neither to a child without a console of its own; `child.kill()` ends the process outright there.
  So the process is ended outright, as a tree: `taskkill /PID <pid> /T /F`, by its full path below
  `%SystemRoot%`. It cannot tidy up then.
- **Tidying up.** If a process that was to be ended exited with anything but 130 or 0, the
  extension removes the temporary file `cfc` documents (`.<name>.<pid>.<n>.tmp` beside the output
  file), which with the process id is known to be the file of that process. So on every system a
  cancelled save leaves the earlier file untouched and no temporary file; only the way there
  differs. On Windows that way is the rule, not the exception.
- **No wait is without a limit**: ten seconds for a process that was asked, five after a kill.
- **A process has ended when it has exited**, not when its output has. Once it has exited, the end
  of its output is waited for two seconds and no more.
- **A cancellation that comes as `cfc` finishes** stays a cancellation; what `cfc` completed is
  kept.

### Memory

Standard output is collected and parsed with `JSON.parse`; the JetBrains plugin reads it as a
stream. Node ships no streaming JSON parser, and one as a dependency would be most of the bundle.
What bounds memory instead: a document for the clipboard is never asked for beyond 32 MiB
(`--max-output`), whatever the setting; the answer of `version` is read up to 64 KiB, which also
bounds what a configured path that is no `cfc` can make the extension read; the list of files of
any other output is read up to 64 MiB (some two hundred thousand files) and the process ended
beyond it, with a failure that says so; the pieces that were read are dropped once they are one
text; of the files of a result only those a notification names are kept (at most 1,000), while the
counts are those of all files. A line of standard error is cut at 64 KiB.

### What is shown is text

VS Code turns `[text](command:…)` in the text of a notification into a link that runs a command
when it is clicked. Much of what a message says is not the extension's own: a file name, a path, a
message of `cfc` or of the system, a revision, a line of standard error of a program that was
configured as `cfc`. `Presentation.plain` is the one function all of it passes through: the
notifier has one way out, and that way makes every message plain, whatever it is made of; so does
the progress. A zero-width space after every `]` takes the link away and leaves the text as it
reads; control characters and characters that do not show or turn the direction of writing are
written out (`\n`, `\u{202e}`). A test puts a name that is a link and holds such characters into
every message the notifier has.

### Links out of the project

`cfc` reads a symbolic link to a file wherever it leads. A repository that holds
`notes.txt -> ~/.aws/credentials` gets that file into a document of the folder the link lies in.
That suits a project of one's own, and is what a run in a trusted workspace does. In a workspace
that is not trusted every run is one that keeps to its project (`--keep-to-project`, cfc 0.9.0:
nothing but regular files inside the root is read, and the document is not written through a link
of the root that leads out of it), as the documentation of `cfc` asks of an editor integration.

The decision is made in one place and passed on as a value: `ContextRequestResolver` sets
`keepToProject` of the request where the workspace is not trusted; `optionsOf` hands it to every run a request is made of (the estimate, the document, both runs of a
save), and `argumentsOf` writes the option. The two names are in one place each (`Feature`, `Cli`).
What such a run leaves aside comes back as files that are skipped (`link_out_of_project`,
`special_file`, `vcs_metadata`), which the notification names like every other, as text.

Such a run refuses a link or a pipe that is named, and it refuses to write the document through a
link, with the same kinds of failure (`outside_project`, `not_a_file`); the path of the failure
tells which. The client knows what it asked for, so it marks a failure whose path is the output
file (`CfcError.pathIsOutput`, set where the answer is read), and the wording goes by that mark:
"The document was not written" and not "The selection cannot be embedded". No message is read for
it.

A `cfc` without the feature (`CfcCapabilities.keepToProject`) does not know the option, and without
it would read a link wherever it leads. The documentation of `cfc` says not to run such a `cfc` on a
project that is not trusted, so the extension does not: the same place that decides answers
`cannot_keep_to_project` instead of a request, before it looks at the selection, and the service
shows the one message for it (the version in use, the version it takes, and the two ways out: the
setting of the path, and Workspace Trust). Nothing is planned, copied or written. That is only ever
a `cfc` of the user's own, since the bundled one has the feature. (The JetBrains plugin runs an
older `cfc` there and documents it; this extension follows the documentation of `cfc`.) The two
commands on changed files
stay off in a workspace that is not trusted, also with a `cfc` that keeps to its project: its git
runs no filter then, but it still follows the configuration inside a `.git` somebody else may have
prepared.

### The bundled binary

A package is built per platform (`vsce package --target`), so an installation holds one `cfc`:
`bin/cfc` (or `cfc.exe`), its two license files and `cfc-bundle.json`, which says the version and
on which machines that `cfc` runs (`hosts`, from the pins: the static Linux binary on Alpine as
well, which is why the package for `alpine-x64` holds the same archive). The extension has no such
list of its own. A package keeps the executable bit, but the extension does not rely on it: it is
set if it is missing, and if that cannot be done the binary is copied once to the global storage
of the extension and that copy is used from then on. Before its first use, and again when the path
in the settings or the file changes, the executable is asked `cfc version --json`; a failure is
not cached. Every way this can go wrong is a `BinaryProblem` value, worded in one place and shown
with a button to the setting.

**The universal package** holds no `bin/`. VS Code installs the package of exactly its platform
where there is one and the universal one everywhere else (it has no rule that gives Windows on arm64 the x64 package, which is why there is a package for `win32-arm64` that holds the x64 binary). There the extension says that this package holds no `cfc` for the
platform, with the button to `cfcLlmContext.cfcPath`.

### What the build refuses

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

## Building and testing

Needs Node 22.13 or newer and, for the first build, a network connection (the `cfc` archive, and
the VS Code the integration tests run in).

```sh
npm ci
npm run check                               # typecheck, lint, unit tests, integration tests in VS Code
npm run package -- --target darwin-arm64    # dist/vsix/cfc-llm-context-darwin-arm64-<version>.vsix
npm run package                             # the packages of every platform, and the universal one
```

`npm run fetch-cfc` puts the pinned `cfc` of this machine into `bin/` (never committed), verified
against its SHA-256; an archive that does not match stops the build and is not kept. Press F5 in
VS Code to run the extension from the sources.

| Kind        | What                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Unit        | `test/unit`, with vitest, in plain Node: arguments from options; JSON and progress parsing of outputs captured from a real `cfc` (`test/fixtures/capture.sh` regenerates them), plus what a later `cfc` may add; the process runner against real processes (arguments as they are, limits, cancellation, a process that ignores the request to end, one whose child holds its pipes); the executor, verifier, resolver and cache; roots and scopes on directories laid out on disk; the suggested branch, also from repositories made to mislead; the use cases with fakes around them (clipboard untouched without a file, several roots, too large, budget, trust, an older `cfc`, one that is not run in a workspace that is not trusted); every text; the manifest against the code; the layering; the build (a wrong checksum stops it).                                                                                        |
| Against cfc | `test/unit/cfc.integration.test.ts`: the client and the generator against the real `cfc` of `bin/` (or `CFC_TEST_BINARY`) on temporary projects: a selection, ignore files above the root, an ignored folder, the changed files of a repository made with git, a budget, a run that keeps to its project (links out of it, a pipe, the data of a repository, a document that is not written through a link; the links and the pipe not on Windows), too large, odd file names, cancellation while a file is written (nothing left behind). Skipped where no `cfc` is pinned for the machine.                                                                                                                                                                                                                                                                                                                                         |
| Integration | `test/integration`, with `@vscode/test-cli`, inside a VS Code of its own with a profile of its own: activation by the first command, each command from the Explorer's arguments to the clipboard and the notification, settings per folder, a multi-root workspace, a custom executable that is no `cfc`, a file name written like a link. A third run (`scripts/test-untrusted.mjs`) starts VS Code in Restricted Mode, which its test runner cannot: the commands on changed files do nothing there, a selection is copied, a link that leads out of the workspace is not read and is named as skipped, a document is not saved through one, and the workspace's values of the restricted settings are not applied. The clipboard, the messages and the dialogs are replaced by recorders through what `activate` returns, so a test run never writes the clipboard of whoever runs it. `VSCODE_TEST_VERSION` chooses the VS Code. |
| On Windows  | No symbolic link and no pipe is made there (a link takes a right a test run need not have), so what is skipped is every test that reads a real one: against `cfc`, a link or a pipe that is left aside or named and a document that is not written through a link; in VS Code, the three tests on links (trusted and in Restricted Mode). What still runs there: the parsing of all of it from the fixtures, the decision and the arguments, the wording, and against the real `cfc.exe` that it says it can keep to its project, that such a run leaves the data of a repository aside, and that it reads a project without links as a run without the option does.                                                                                                                                                                                                                                                                 |

## Versions

- `engines.vscode` is the oldest VS Code the extension says it runs in, and `@types/vscode` is
  pinned to exactly that version, so an API that it lacks does not compile. Its Node is 22, which
  is what the bundle is built for.
- The tools of the build are pinned to exact versions in `package.json`, with `package-lock.json`.
  TypeScript is the newest that `typescript-eslint` supports.
- There is no dependency at run time: `dist/extension.js` is the extension.
