import type { CfcClient } from '../client/client';
import { CancelledError, CfcException, CfcFailedError } from '../client/model/errors';
import { capabilitiesOf, type ConcatResult } from '../client/model/results';
import {
  NothingToEmbedError,
  type ContextGenerator,
  type ContextRequest,
  type RunOptions,
} from '../context/generator';
import type { CfcNotifier, ResultNote } from '../notification/notifier';
import * as Presentation from '../presentation/presentation';
import type { CfcSettings, SettingsSource } from '../settings/settings';
import { Texts } from '../texts';
import type { Clipboard, ProgressRunner, Workspace } from './ports';
import type { ContextRequestResolver, ContextSpec } from './requestResolver';

export interface ServiceParts {
  readonly client: Pick<CfcClient, 'binary' | 'knownBinary'>;
  readonly generator: Pick<ContextGenerator, 'render' | 'save' | 'estimate'>;
  readonly resolver: ContextRequestResolver;
  readonly settings: SettingsSource;
  readonly workspace: Workspace;
  readonly progress: ProgressRunner;
  readonly clipboard: Clipboard;
  readonly notifier: CfcNotifier;
}

interface Resolved {
  readonly request: ContextRequest;
  readonly settings: CfcSettings;
  readonly note: ResultNote;
}

/**
 * What the extension does, for every command alike: copy a document, save one. It puts the parts
 * together and does none of their work: the resolver says what to run, the generator runs it, as
 * a task with progress, and the notifier reports.
 *
 * **One run at a time.** A window has one clipboard and one user: while a run is under way, a
 * second one is refused with a message. (The first can be cancelled at its progress.)
 *
 * Failures do not leave this class as exceptions: the user is told, and the operation yields
 * nothing.
 */
export class LlmContextService {
  private running = false;
  /** Aborted when the extension is unloaded: a cfc that is still at work is then ended like a cancelled one. */
  private readonly lifetime = new AbortController();

  constructor(private readonly parts: ServiceParts) {}

  /** Ends the run that is under way, if there is one: no cfc outlives the extension. */
  dispose(): void {
    this.lifetime.abort();
  }

  /**
   * Whether the changed files can be asked for here, as far as that is known without waiting: if
   * not, the user is told why, and nothing is to be asked of them or read of the repository. (A
   * cfc that has not said yet what it can do is asked by the run, which then says.)
   */
  changesAvailable(): boolean {
    const { client, workspace, notifier } = this.parts;
    if (!workspace.isTrusted()) {
      notifier.changesUntrusted();
      return false;
    }
    const known = client.knownBinary();
    if (known && !capabilitiesOf(known.version).changed) {
      notifier.changesUnsupported(known.version.version);
      return false;
    }
    return true;
  }

  /**
   * Generates the document and puts it on the clipboard, unless it is larger than the settings
   * (or the memory) allow. A document without a file never reaches the clipboard: what is on it
   * stays.
   */
  async copyToClipboard(spec: ContextSpec): Promise<void> {
    await this.exclusively(async () => {
      const title = spec.changes ? Texts.progress.copyChanged : Texts.progress.copy;
      const done = await this.run(title, spec, async (resolved, run) => {
        try {
          return await this.parts.generator.render(
            resolved.request,
            resolved.settings.maxClipboardBytes,
            run,
          );
        } catch (error) {
          if (!(error instanceof CfcFailedError) || error.error.kind !== 'output_too_large') throw error;
          await this.offerAlternatives(spec, resolved, error.error.limit, run.signal);
          return undefined;
        }
      });
      if (!done) return;
      // The generator hands out no result without a document.
      if (done.result.document === undefined) return;
      await this.parts.clipboard.write(done.result.document);
      this.parts.notifier.copied(done.result, done.note);
    });
  }

  /** Generates the document into a file. A file has no size limit. */
  async saveToFile(spec: ContextSpec, file: string): Promise<void> {
    await this.exclusively(async () => {
      const title = Presentation.plain(Texts.progress.save(Presentation.brief(Presentation.fileName(file))));
      const done = await this.run(title, spec, (resolved, run) =>
        this.parts.generator.save(resolved.request, file, run),
      );
      if (done) this.parts.notifier.saved(done.result, file, done.note);
    });
  }

  /**
   * The document does not fit the clipboard: say how large it is and what can be done. cfc gives
   * up at the limit without knowing the size, so the size is the estimate of a plan: a scan, for
   * which no file is read. If that cannot be had, the message does without.
   */
  private async offerAlternatives(
    spec: ContextSpec,
    resolved: Resolved,
    limit: number | undefined,
    signal?: AbortSignal,
  ): Promise<void> {
    let estimated: number | undefined;
    try {
      estimated = await this.parts.generator.estimate(resolved.request, signal);
    } catch (error) {
      if (!(error instanceof CfcException)) throw error;
    }
    if (estimated !== undefined && limit !== undefined && estimated <= limit) estimated = undefined;
    this.parts.notifier.tooLargeForClipboard(limit, estimated, resolved.settings.format, (file) =>
      this.saveToFile(spec, file),
    );
  }

  private async exclusively(operation: () => Promise<void>): Promise<void> {
    if (this.running) {
      this.parts.notifier.busy();
      return;
    }
    this.running = true;
    try {
      await operation();
    } catch (error) {
      this.parts.notifier.unexpected(error);
    } finally {
      this.running = false;
    }
  }

  private async run(
    title: string,
    spec: ContextSpec,
    operation: (resolved: Resolved, run: RunOptions) => Promise<ConcatResult | undefined>,
  ): Promise<{ result: ConcatResult; note: ResultNote } | undefined> {
    const { client, resolver, settings: settingsSource, workspace, progress, notifier } = this.parts;
    // Whoever asks: no run that has git started in a workspace that is not trusted.
    if (spec.changes && !workspace.isTrusted()) {
      notifier.changesUntrusted();
      return undefined;
    }
    try {
      // Everything that may take time is inside the task, where it shows and can be cancelled: also asking the
      // executable what it is, the first time (a cfc of the user's own may be slow to say).
      return await progress.run(title, async (cancelled, reporter) => {
        const signal = AbortSignal.any([cancelled, this.lifetime.signal]);
        reporter.report(Texts.progress.starting);
        const binary = await client.binary(signal);
        const settings = settingsSource.read(spec.items[0]?.path);
        const resolution = await resolver.resolve(spec, {
          workspaceFolders: workspace.folders(),
          trusted: workspace.isTrusted(),
          settings,
          capabilities: capabilitiesOf(binary.version),
        });
        switch (resolution.kind) {
          case 'nothing_selected':
            notifier.nothingSelected();
            return undefined;
          case 'several_roots':
            notifier.severalRoots(resolution.roots);
            return undefined;
          case 'changes_unsupported':
            notifier.changesUnsupported(binary.version.version);
            return undefined;
          case 'cannot_keep_to_project':
            notifier.untrustedUnsupported(binary.version.version);
            return undefined;
          case 'resolved': {
            const note: ResultNote = {
              changes: spec.changes,
              budgetNotAppliedBy: resolution.budgetApplied ? undefined : binary.version.version,
            };
            const result = await operation(
              { request: resolution.request, settings, note },
              {
                signal,
                onProgress: (event) => {
                  const shown = Presentation.progress(event);
                  if (shown) reporter.report(shown.message, shown.fraction);
                },
              },
            );
            return result && { result, note };
          }
        }
      });
    } catch (error) {
      if (error instanceof CancelledError) return undefined;
      if (error instanceof NothingToEmbedError) notifier.nothingToEmbed(error.reason);
      else if (error instanceof CfcException) notifier.failed(error);
      else throw error;
      return undefined;
    }
  }
}
