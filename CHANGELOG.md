# Changelog

All notable changes to CFC LLM Context for VS Code are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), the versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.1] - 2026-12-10

### Changed

- The bundled `cfc` is 0.10.0. In a workspace that is not trusted (Restricted Mode) your global
  gitignore and the `.git/info/exclude` of the repository now apply: what you hide everywhere
  (`.env`, the files of an editor) is no longer listed or embedded there unless the repository
  takes it back (`!.env`). A document of such a run can hold fewer files than before, never more;
  patterns in `cfcLlmContext.alwaysIgnore` that made up for the missing rules still work and are no
  longer needed. The repository has no say in where the global gitignore is, and
  `.git/info/exclude` is read through no link. A trusted workspace is read as before, and so is a
  workspace that is not trusted with a `cfc` 0.9.x of your own.

## [0.1.0] - 2026-12-08

### Added

- **Copy as LLM Context** and **Save LLM Context As…** in the context menu of the Explorer, for any
  selection of files and folders, and in the Command Palette for the file of the active editor: one
  document for a language model, as plain text, Markdown or XML.
- **Copy Changed Files as LLM Context**: the files that differ from the last commit and the new
  ones, as git tells them, for the whole workspace folder (or repository). A setting adds the
  unified diff.
- **Copy Changes Since… as LLM Context** asks for a branch, a tag or a commit and copies what the
  work has changed since it left it. It suggests the default branch of the repository.
- A **token budget** as a setting (as in `100k`): a document then holds the files that fit, the
  important ones first, and the notification says how many were left out.
- Progress with **Cancel**: cancelling ends `cfc` and what it started, and leaves no partial
  document and no temporary file.
- A notification after every run: files, size, tokens (`cl100k_base`), what was skipped and why.
  A document that is too large for the clipboard is not copied; it can be saved instead.
- The ignore files of the repository are respected, also when the workspace folder lies below its
  root. A selection that holds no file to embed leaves the clipboard as it is.
- Multi-root workspaces: a run uses the settings of the folder its selection is in; a selection
  across several roots is refused with a message that names them.
- Workspace Trust: in a workspace that is not trusted the two commands on changed files are
  disabled (git would run the filters the repository configures), and the workspace cannot switch
  off the ignore files. A workspace can never set the path to `cfc`.
- In a workspace that is not trusted every run keeps to its project (cfc 0.9.0 or newer): only
  regular files inside the folder are embedded; a symbolic link that leads out of it, a named pipe
  and the data of `.git` are not read, and the notification names each as skipped, with the reason;
  a document is not saved through such a link; only the ignore files of the repository apply, those
  above the folder included. A `cfc` of your own that is older cannot do that and is not run there:
  copying and saving say so, and nothing is copied or written. A trusted workspace is read as
  before.
- Settings under `cfcLlmContext.*`: format, directory tree, `.gitignore`, patterns that are always
  ignored, token budget, diff, the largest clipboard document, and the path to a `cfc` of your own
  (0.7.0 or newer; one without the changed files or the token budget is told as that).
- Packages for macOS (arm64, x64), Windows (x64, arm64), Linux (x64) and Alpine Linux (x64), each with
  `cfc` 0.9.0 for its platform, verified against the checksums of its release, and a universal
  package without a `cfc` for every other platform, which asks for the path of one.
- What a notification shows of a file name, a path or a message of `cfc` is shown as text: it
  cannot become a link that runs a command.
