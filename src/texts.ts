/**
 * Every text the extension says at run time, in one place. (The texts of the manifest, which VS
 * Code shows before the extension is loaded, are in `package.nls.json`.) Values are worded for a
 * person in `presentation`; this file only holds the sentences.
 *
 * A message of VS Code is one line of plain text with a few buttons: each of these says the
 * essence first, and what needs more room is a button or in the README.
 */
/** How a whole number is written, everywhere: `1,234,567`. */
const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

export function formatInteger(number: number): string {
  return integer.format(number);
}

function files(count: number): string {
  return count === 0 ? 'No files' : count === 1 ? '1 file' : `${integer.format(count)} files`;
}

export const Texts = {
  separator: ' · ',
  more: (count: number) => `+${integer.format(count)} more`,

  progress: {
    copy: 'Generating LLM context',
    copyChanged: 'Generating LLM context of the changed files',
    save: (fileName: string) => `Saving LLM context to ${fileName}`,
    starting: 'Starting cfc…',
    scanning: (entries: string) => `Scanning… ${entries} entries`,
    fitting: (offered: string, total: string) =>
      `Fitting files into the token budget… ${offered} of ${total}`,
    file: (index: string, total: string, name: string) => `File ${index} of ${total}: ${name}`,
    cancelling: 'Cancelling…',
  },

  summary: {
    files,
    tokens: (count: string, encoding: string) => `${count} tokens (${encoding})`,
    leftOutForBudget: (count: number, budget: string) =>
      `${count === 1 ? '1 file' : `${integer.format(count)} files`} left out to fit ${budget} tokens.`,
    deleted: (count: number, names: string) => `Deleted ${integer.format(count)}: ${names}.`,
    skipped: (count: number, names: string) => `Skipped ${integer.format(count)}: ${names}.`,
    budgetNotApplied: (version: string, needed: string) =>
      `The token budget was not applied: cfc ${version} keeps none, that takes cfc ${needed} or newer.`,
  },

  copied: (summary: string) => `LLM context copied: ${summary}`,
  copiedChanges: (of: string, summary: string) => `${of} copied: ${summary}`,
  saved: (fileName: string, summary: string) => `LLM context saved to ${fileName}: ${summary}`,
  changesOf: (root: string) => `Changes in ${root} since the last commit`,
  changesOfSince: (root: string, revision: string) => `Changes in ${root} since ${revision}`,

  nothingSelected:
    'Nothing selected. Select files or folders in the Explorer, or open a file, on this machine.',
  severalRoots: (roots: string) =>
    `The selection spans several roots: ${roots}. A document has one root; select from one workspace folder or repository.`,
  nothingToEmbed:
    'No file to embed: everything selected is ignored or filtered out. Nothing was copied or written.',
  nothingToEmbedFolders: (folders: string) =>
    `No file to embed: ${folders} ${folders.includes(',') ? 'are' : 'is'} ignored. Nothing was copied or written.`,
  nothingToEmbedIgnoreFiles: (ignoreFiles: string) =>
    `No file to embed: everything is hidden by ${ignoreFiles}. Nothing was copied or written.`,
  nothingFits: (budget: string) => `No file fits the token budget: not one file fits into ${budget} tokens.`,
  nothingChanged: 'No changed files: nothing here differs from the last commit.',
  nothingChangedSince: (revision: string) => `No changed files: nothing here has changed since ${revision}.`,
  changesUnsupported: (version: string, needed: string) =>
    `Changed files need a newer cfc: the cfc in use is ${version}, and telling them takes cfc ${needed} or newer. ` +
    'Clear the path to cfc in the settings to use the bundled one.',
  changesUntrusted:
    'Not available in a workspace that is not trusted: for the changed files git is started, and git runs the filters its repository configures.',
  untrustedUnsupported: (version: string, needed: string) =>
    `Not available in a workspace that is not trusted with this cfc: the cfc in use is ${version}, and it cannot keep to the project ` +
    `(it reads a link wherever it leads); that takes cfc ${needed} or newer. ` +
    'Clear the path to cfc in the settings to use the bundled one, or trust the workspace.',
  noFolder: 'Open a folder, or select a file, to tell the changed files of.',
  busy: 'Already generating an LLM context. Wait for it, or cancel it at its progress notification.',
  tooLarge: (estimated: string, limit: string) =>
    `Too large for the clipboard: about ${estimated}; the limit is ${limit}.`,
  tooLargeLimit: (limit: string) => `Too large for the clipboard: more than the limit of ${limit}.`,
  tooLargeUnknown: 'Too large for the clipboard: more than the clipboard limit.',

  action: {
    saveInstead: 'Save instead…',
    openSettings: 'Open Settings',
    open: 'Open',
    reveal: 'Reveal',
    manageTrust: 'Manage Workspace Trust',
  },

  skip: {
    binary: 'binary',
    too_large: 'too large',
    unreadable: 'unreadable',
    directory: 'link to a folder',
    link_out_of_project: 'link out of the project',
    special_file: 'not a file',
    vcs_metadata: 'repository data',
    ignored: 'ignored',
    over_budget: 'over budget',
    deleted: 'deleted',
  },

  warning: {
    ignoredFromAbove: (ignoreFile: string) => `Everything is hidden by ${ignoreFile}.`,
    outputInProject: (file: string) => `Left out, as it is the output file: ${file}.`,
  },

  failure: {
    binary: 'cfc cannot be run',
    invalidPattern: 'Invalid pattern',
    tooLarge: 'The document is too large',
    tokenBudget: 'The token budget is too small',
    revision: 'No such branch, tag or commit',
    git: 'Git cannot tell what changed',
    write: 'The document was not written',
    read: 'cfc could not read its input',
    selection: 'The selection cannot be embedded',
    cancelled: 'cfc was interrupted',
    generic: 'cfc failed',
    protocol: 'cfc answered unexpectedly',
    unexpected: 'CFC LLM Context failed unexpectedly',
    tooLargeLimit: (limit: string) => `The document would be larger than the limit of ${limit}.`,
    tokenBudgetNeeded: (needed: string, budget: string) =>
      `The document takes ${needed} tokens before its first file (header, tree, changes, diff); the budget is ${budget}. ` +
      'Raise the budget, or leave out the tree or the diff.',
    usage: (message: string) =>
      `cfc did not accept the arguments of the extension (${message}). Please report this.`,
    schema: (found: number, supported: number) =>
      `cfc writes JSON schema ${found}; the extension reads ${supported}. Update the extension, or set another cfc.`,
    outputLimit: (limit: string) => `cfc wrote more than ${limit}. Is the configured executable a cfc?`,
  },

  binary: {
    customNotFound: (path: string) => `No cfc at the configured path: ${path}`,
    customNotExecutable: (path: string) => `The configured cfc may not be executed: ${path}`,
    unsupportedPlatform: (platform: string, arch: string) =>
      `This package of the extension holds no cfc for ${platform} (${arch}). Install cfc and set its path in the setting cfcLlmContext.cfcPath.`,
    bundleMissing: (expectedAt: string) =>
      `The bundled cfc is missing (${expectedAt}). Reinstall the extension, or set the path of a cfc in the settings.`,
    installFailed: (detail: string) =>
      `The bundled cfc could not be made runnable (${detail}). Set the path of a cfc in the settings.`,
    notRunnable: (path: string, detail: string) => `Not a cfc the extension can use: ${path} (${detail})`,
    incompatibleSchema: (path: string, found: number, supported: number) =>
      `${path} writes JSON schema ${found}; the extension reads ${supported}.`,
    tooOld: (path: string, version: string, minimum: string, missing: string) =>
      `${path} is cfc ${version}, which lacks ${missing}. The extension needs cfc ${minimum} or newer: ` +
      'update it, or clear the path in the settings to use the bundled one.',
  },

  save: {
    title: 'Save LLM Context',
    button: 'Save',
    defaultName: 'llm-context',
    notLocal: 'The document can only be saved to a file on the machine the workspace is on.',
  },

  since: {
    title: 'Copy Changes Since…',
    prompt: 'Branch, tag or commit to tell the changes from',
    placeholder: 'main, origin/main, v1.2.0, HEAD~3',
    empty: 'Name a branch, a tag or a commit',
    option: 'A revision does not begin with "-"',
  },
} as const;
