/** The exit codes of cfc the client acts on (`docs/cli.md`); every other outcome is read from the JSON. */
export const ExitCode = {
  SUCCESS: 0,
  /** The run was told to end and has tidied up: no partial output, no temporary file. */
  CANCELLED: 130,
} as const;
