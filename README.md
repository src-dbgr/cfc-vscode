# CFC LLM Context

[![Visual Studio Marketplace](https://vsmarketplacebadges.dev/version/src-dbgr.cfc-llm-context.svg)](https://marketplace.visualstudio.com/items?itemName=src-dbgr.cfc-llm-context)

Turns files and folders of a workspace into **one document for a language model**: a header, the
directory tree and the files, as plain text, Markdown or XML. Select them in the Explorer, choose
**Copy as LLM Context**, and paste.

The work is done by [`cfc`](https://github.com/src-dbgr/context-file-concat) (Context File
Concatenator), a command-line tool that comes with the extension. The extension runs `cfc` as a
process and implements none of its logic: which files are taken, how they are decoded and what a
document looks like is decided by `cfc`, in VS Code exactly as at a shell. The same tool is behind
[CFC LLM Context for JetBrains IDEs](https://plugins.jetbrains.com/plugin/37120-cfc-llm-context).

**Nothing leaves your machine.** The extension makes no network request, sends no telemetry and
talks to no service; it starts one local program and reads what that writes.

## Features

In the context menu of the Explorer, on files and folders, with any number of them selected:

- **Copy as LLM Context** puts the document on the clipboard.
- **Save LLM Context As…** asks for a file and writes the document there. The file is only ever
  replaced by a complete document. The dialog opens in your home directory, outside the workspace:
  a document that is saved into the project would be embedded by the next run.
- **Copy Changed Files as LLM Context** copies the files that differ from the last commit and the
  new ones, as git tells them, for the whole workspace folder (or repository) the selection is in.
  A setting adds the unified diff.
- **Copy Changes Since… as LLM Context** asks for a branch, a tag or a commit and copies what the
  work has changed since it left it, committed or not. It suggests the default branch of the
  repository.

The same commands are in the Command Palette (category **CFC**), where they act on the file of the
active editor, and the two on changed files on the workspace folder.

Afterwards a notification tells how many files, bytes and tokens (`cl100k_base`) the document has,
which files were skipped and why (binary, too large, unreadable), which changed files were deleted,
and how many files a token budget left out.

While a document is generated there is a progress notification with **Cancel**. Cancelling ends
`cfc` and whatever it started, and the clipboard and an earlier file stay as they are: a file is
only ever replaced by a complete document. On macOS and Linux `cfc` is asked to end and removes
the temporary file it was writing itself. On Windows a process cannot be asked that way, so it is
ended outright and the extension removes that file after it (`.<name>.<pid>.<n>.tmp` beside the
output file). One case is left over, on every system: after a `cfc` that had to be killed, the
temporary file of an output file whose name is longer than 200 bytes is not found and stays, hidden
and harmless.

### What is embedded

- **Folders are embedded as `cfc` sees them**: `.gitignore`, `.ignore`, `.git/info/exclude` and
  your global gitignore respected, also the ignore files of the repository above the workspace
  folder. `.git` is never embedded.
- **A file that is selected by name is embedded even if an ignore file names it**: you asked for
  it. This is the one difference between selecting a folder and selecting the files in it.
- **The directory tree** of a selection is the tree of what is embedded (the files of the document
  and the folders that lead to them), not the listing of the whole folder.
- **No file, no document.** If nothing of what is selected passes the ignore files, nothing is
  copied and nothing is written; the clipboard and an earlier file stay as they are, and a
  notification says so.
- **The root** of a document (what its paths begin with) is the workspace folder that holds the
  selection; a git repository inside that folder is a root of its own, and so is a file outside of
  the workspace (its repository, else its folder).
- **A selection has one root.** In a multi-root workspace, a selection across two workspace
  folders (or across a folder and a repository nested in it) is refused with a message that names
  the roots. A root that held all of it would be a directory nobody chose.
- **One run at a time.** While a document is being generated, a second request is refused; the
  first can be cancelled.

### Too large for the clipboard

A document larger than the configured maximum (8 MiB by default, and never more than 32 MiB, as a
document for the clipboard is held in memory) is not copied. The notification says about how large
it would be and offers **Save instead…**: a file has no limit.

### Token budget

With `cfcLlmContext.tokenBudget` set (as in `100k`), a document holds the files that fit into that
many tokens, the important ones first (the README and the manifests of the project, then files
near the root, small before large; lock files, generated and vendored code last). The rule is
`cfc`'s and is
[documented there](https://github.com/src-dbgr/context-file-concat/blob/main/docs/cli.md#a-budget-of-tokens).
The notification says how many files were left out.

## Installation

- **From the Marketplace**: install
  [CFC LLM Context](https://marketplace.visualstudio.com/items?itemName=src-dbgr.cfc-llm-context) from
  the Visual Studio Marketplace, or search for "CFC LLM Context" in the Extensions view of VS Code.
  VS Code picks the package for your platform.
- **From a file**: take the `.vsix` for your platform from the
  [releases](https://github.com/src-dbgr/cfc-vscode/releases), then **Extensions: Install from
  VSIX…** in the Command Palette.

| Platform             | Package        | Bundled `cfc`                                                       |
| -------------------- | -------------- | ------------------------------------------------------------------- |
| macOS, Apple silicon | `darwin-arm64` | `aarch64-apple-darwin`                                              |
| macOS, Intel         | `darwin-x64`   | `x86_64-apple-darwin`                                               |
| Windows, x64         | `win32-x64`    | `x86_64-pc-windows-msvc`                                            |
| Windows, arm64       | `win32-arm64`  | `x86_64-pc-windows-msvc` (runs through the emulation of Windows 11) |
| Linux, x64           | `linux-x64`    | `x86_64-unknown-linux-musl` (static, any distribution)              |
| Alpine Linux, x64    | `alpine-x64`   | `x86_64-unknown-linux-musl` (the same binary)                       |
| every other          | universal      | none                                                                |

On every other platform (Linux on arm64, Alpine on arm64, …) VS Code installs the universal
package, which holds no `cfc`. The extension then says so when it is first used, with a button to
the setting: install `cfc` yourself (`cargo install`, a package manager, or a release archive: see
[its documentation](https://github.com/src-dbgr/context-file-concat/blob/main/docs/cli.md#install))
and set `cfcLlmContext.cfcPath`. (The package for Windows on arm64 holds the x64 `cfc`, as there is
no `cfc` built for arm64. Windows 11 runs it; Windows 10 on arm64 cannot, and the extension then
says that the bundled `cfc` cannot be run, with the same button.)

Requirements: VS Code 1.101 or newer. The two commands on changed files need git 2.30 or newer on
the `PATH`. In a window that is connected to another machine (SSH, a container, WSL) the extension
runs on that machine, with the `cfc` for it.

## Settings

| Setting                          | Default | Scope   |                                                                                                                                        |
| -------------------------------- | ------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `cfcLlmContext.format`           | `plain` | folder  | The layout of a document: `plain`, `markdown` or `xml`.                                                                                |
| `cfcLlmContext.includeTree`      | `true`  | folder  | Include the directory tree.                                                                                                            |
| `cfcLlmContext.respectGitignore` | `true`  | folder  | Respect `.gitignore` and `.ignore` files.                                                                                              |
| `cfcLlmContext.alwaysIgnore`     | `[]`    | folder  | Patterns in gitignore syntax that every run ignores, on top of the ignore files. They do not apply to a file that is selected by name. |
| `cfcLlmContext.tokenBudget`      | (none)  | folder  | The most tokens a document may have, as in `100k` or `1M`.                                                                             |
| `cfcLlmContext.includeDiff`      | `false` | folder  | Add the unified diff to a document of changed files.                                                                                   |
| `cfcLlmContext.maxClipboardSize` | `8M`    | window  | The largest document that is copied to the clipboard, as in `8M`; empty for 32 MiB.                                                    |
| `cfcLlmContext.cfcPath`          | (none)  | machine | A `cfc` executable of your own; empty for the bundled one.                                                                             |

"Folder" settings can differ per workspace folder; a run uses those of the folder its selection is
in.

### A `cfc` of your own

Any `cfc` from 0.7.0 on works. The extension asks it `cfc version --json` before its first use and
goes by what it says it can do. One that is too old, or is no `cfc`, is refused with a message
that says what is wrong. With a `cfc` older than 0.8.0 the two commands on changed files say that
they need a newer one, and a token budget is not applied, which the notification says. A `cfc`
older than 0.9.0 is not run in a workspace that is not trusted, as it cannot keep to its project
(see [Security and Workspace Trust](#security-and-workspace-trust)).

## Security and Workspace Trust

- **No shell.** `cfc` is started directly, with its arguments as an array; the selection is
  written to its standard input. Nothing in a file name, a pattern or a revision is ever
  interpreted by a shell.
- **In a workspace that is not trusted** (Restricted Mode) the extension works, with limits:
  - **Copy Changed Files** and **Copy Changes Since…** are disabled. For them `cfc` starts git,
    and git runs the filters the repository configures (`filter.<name>.clean`, as every
    `git status` there does): programs a repository names.
  - The workspace's values of `cfcLlmContext.respectGitignore` and `cfcLlmContext.alwaysIgnore`
    are not applied: the settings of a repository cannot switch off the ignore files. (What the
    ignore files name is the repository's own doing, there as everywhere.)
  - Copying and saving a selection are available, with a `cfc` that can keep to its project:
    they start no program but `cfc`, which only reads files.
  - **Every run keeps to its project** (`cfc --keep-to-project`, with cfc 0.9.0 or newer): only
    regular files inside the folder it runs on are embedded, searched and listed. A symbolic link
    that leads out of it is not read, and neither is what is no file (a named pipe, a device) or
    anything of `.git`; the notification names each as skipped, with the reason (link out of the
    project, not a file, repository data). A link or a pipe that is itself selected by name fails
    the run with a message that says which one it was. A document is not saved through a link of
    the workspace that leads out of it; the message then says that it was not written.
  - What such a run reads outside of its folder are ignore rules, which hide an entry and do
    nothing else: the `.gitignore` and `.ignore` files of the directories above it, up to the root
    of the repository the folder lies in (and none of them through a link out of that repository),
    so that what the repository hides stays hidden in a document of a folder below its root; and,
    with cfc 0.10.0 or newer (the bundled one), your global gitignore and the `.git/info/exclude`
    of the repository, so that what you hide everywhere (`.env`, the files of an editor) stays
    hidden there too. Where the global gitignore is, only your own git configuration says, never
    the repository's; `.git/info/exclude` is read as a regular file and through no link. An older
    `cfc` of your own reads neither of the two there: with it, name what you hide everywhere in
    `cfcLlmContext.alwaysIgnore` of your user settings.
  - **A `cfc` of your own that is older than 0.9.0 is not run there**: it cannot keep to its
    project and would read a link wherever it leads. Copying and saving then say so, with the
    version in use, and nothing is copied or written. Clear `cfcLlmContext.cfcPath` to use the
    bundled `cfc`, set a newer one, or trust the workspace.
- **In a trusted workspace symbolic links are followed, also out of the workspace.** `cfc` reads a
  link to a file wherever it leads: a repository that holds `notes.txt -> ~/.aws/credentials` gets
  the content of that file into a document of the folder the link lies in, and the ignore files do
  not prevent that. (A link to a directory is not followed, and a link into `.git` is left out.)
  That is what trusting a workspace means here; a repository somebody else made is better opened
  in Restricted Mode.
- **What keeping to the project is not.** It bounds what `cfc` reads and writes. Everything inside
  the folder is still read if it is listed or selected (a `.env` that no ignore file hides), a file
  may hold text that instructs the model that reads the document, and a hard link to a file
  elsewhere is a file of the folder, to `cfc` as to every other program.
- **A notification shows text, never a link from a file.** Whatever a file name, a path, a
  revision or a message of `cfc` holds is shown as text: it cannot become a link that runs a
  command, and characters that do not show are written out.
- **The path to `cfc` is a setting of the machine.** A workspace cannot set
  `cfcLlmContext.cfcPath`, trusted or not: opening a repository never chooses the program that is
  run.
- **The bundled `cfc` is pinned.** The build downloads the release archives of `cfc` and refuses
  one that does not hash to the SHA-256 recorded in
  [`cfc-binaries.json`](https://github.com/src-dbgr/cfc-vscode/blob/main/cfc-binaries.json).
- **The branch that is suggested** for "Copy Changes Since…" is read from the files of the
  repository without running git, as from files somebody else wrote: regular files only, a bounded
  part of each, and only a name git would take for a branch.

## Privacy

The extension collects nothing and sends nothing. It has no telemetry, makes no network request
and has no account. A document goes where you put it: on your clipboard, or into the file you
name. What you then paste into a language model is your decision, and worth a look first: a
document holds the files you selected as they are.

## Documentation

- [`docs/architecture.md`](https://github.com/src-dbgr/cfc-vscode/blob/main/docs/architecture.md):
  the layers and the decisions behind them, and how to build and test.
- [`CHANGELOG.md`](https://github.com/src-dbgr/cfc-vscode/blob/main/CHANGELOG.md)
- [`CONTRIBUTING.md`](https://github.com/src-dbgr/cfc-vscode/blob/main/CONTRIBUTING.md): how to
  build, test and propose a change.
- [`SECURITY.md`](https://github.com/src-dbgr/cfc-vscode/blob/main/SECURITY.md): how to report a
  vulnerability, in private.
- [`docs/cli.md` of cfc](https://github.com/src-dbgr/context-file-concat/blob/main/docs/cli.md):
  the interface the extension talks to.

## License

[MIT](https://github.com/src-dbgr/cfc-vscode/blob/main/LICENSE). The bundled `cfc` is MIT as well;
its license and the one of the `cl100k_base` vocabulary it contains lie beside the executable in
the extension (`bin/LICENSE`, `bin/cl100k_base.vocab.LICENSE`) and in
[`licenses/`](https://github.com/src-dbgr/cfc-vscode/tree/main/licenses) of the repository.
