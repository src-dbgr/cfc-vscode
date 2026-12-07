/** Shows what a run is doing. */
export interface ProgressReporter {
  /**
   * @param message what the run is at
   * @param fraction how far it is, from 0 to 1, where that is known
   */
  report(message: string, fraction?: number): void;
}

/**
 * Runs a task where the user sees it and can cancel it. Cancelling aborts the signal; the task
 * ends when what it started has ended.
 */
export interface ProgressRunner {
  run<T>(title: string, task: (signal: AbortSignal, progress: ProgressReporter) => Promise<T>): Promise<T>;
}

export interface Clipboard {
  write(text: string): Promise<void>;
}

/** What the extension needs to know of the window it runs in. */
export interface Workspace {
  /** The folders of the workspace on this machine, absolute; empty if none is open. */
  folders(): readonly string[];
  /** Whether the user has said to trust the workspace: only then may a program of a repository be run. */
  isTrusted(): boolean;
}
