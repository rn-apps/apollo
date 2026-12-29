import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { Router } from '@angular/router';
import { RnfButton, RnfModals, RnfToasts } from '@rn-forge/ng-tailwind';
import { firstValueFrom } from 'rxjs';
import { grouped } from '../../core/format';
import { LiveState } from '../../core/live/live-state';
import { urlState } from '../../core/url-state';
import { mediaCapabilities } from '../../domain/media/capabilities';
import { MediaTarget } from '../../domain/media/media';
import { ExactFilters, MediaRow } from '../../domain/workspace/media-list';
import { Workspace, WorkspaceAction } from '../../domain/workspace/workspace';
import { PageHero } from '../../shell/page-hero';
import { InboxDiscard } from './discard';
import { ImportDialog } from './import-dialog';
import { InboxFilters } from './inbox-filters';
import { createInboxSource } from './inbox-source';
import { Promotion } from './promotion';

/** The Inbox page: the staged files in the workspace grid, and import into it. */
@Component({
  selector: 'app-inbox-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  imports: [InboxFilters, PageHero, RnfButton, Workspace],
  template: `
    <app-page-hero title="Inbox">
      <span heroMeta>Files waiting to join the library</span>
      <button
        heroActions
        type="button"
        rnfButton
        variant="primary"
        (click)="importPaths()">
        Import file or folder
      </button>
    </app-page-hero>
    <app-workspace
      class="min-h-0 flex-1 px-4 py-4 md:px-8 md:py-5"
      [source]="source"
      columns="inbox"
      [bulkActions]="actions"
      [initialSelection]="initialSelection"
      searchPlaceholder="Search the inbox…"
      [exact]="exact()"
      [emptyText]="filtered() ? 'No files match' : 'Nothing waiting'"
      [emptyHint]="filtered() ? null : hint">
      <app-inbox-filters workspaceFilters [counts]="source.counts()" />
    </app-workspace>
  `,
})
export class InboxPage {
  private readonly url = urlState();
  private readonly router = inject(Router);
  private readonly modals = inject(RnfModals);
  private readonly toasts = inject(RnfToasts);
  private readonly discard = inject(InboxDiscard);
  private readonly live = inject(LiveState);
  private readonly promotion = inject(Promotion);
  /** The files a left review still holds, selected again. */
  protected readonly initialSelection: readonly MediaTarget[] = this.promotion
    .paths()
    .map((path) => ({ kind: 'inbox', path }));
  protected readonly actions: readonly WorkspaceAction[] = [
    {
      id: 'promote',
      label: (count) => `Promote ${grouped(count)}`,
      variant: 'primary',
      // Promotion needs what a tag write needs: `library_mutation`.
      capability: () => mediaCapabilities(this.live.status()).tags,
      run: (targets, rows) => this.promote(targets, rows),
    },
    {
      id: 'discard',
      label: (count) => `Discard ${grouped(count)}`,
      variant: 'danger',
      capability: () => ({ available: true }),
      run: (targets) => void this.discard.run(targets),
    },
  ];
  protected readonly source = createInboxSource();
  protected readonly hint =
    'Imported and downloaded files arrive here before they join the library';
  protected readonly exact = computed((): ExactFilters => {
    const state = this.url.state();
    const missing = this.url.missing();
    return { ...(state && { state }), ...(missing && { missing }) };
  });
  /** Whether a search or a filter narrows the list. */
  protected readonly filtered = computed(
    () =>
      (this.url.q() ?? '').trim() !== '' ||
      Object.keys(this.exact()).length > 0,
  );

  constructor() {
    this.promotion.paths.set([]);
  }

  /** Opens the review on the targets, in list order. */
  private promote(
    targets: readonly MediaTarget[],
    rows: readonly MediaRow[],
  ): void {
    const paths = (all: readonly MediaTarget[]) =>
      all.flatMap((t) => (t.kind === 'inbox' ? [t.path] : []));
    const listed = paths(rows.map((row) => row.target));
    const selected = paths(targets);
    this.promotion.paths.set([
      ...listed.filter((path) => selected.includes(path)),
      ...selected.filter((path) => !listed.includes(path)),
    ]);
    void this.router.navigate(['/inbox/promote']);
  }

  protected async importPaths(): Promise<void> {
    const ref = this.modals.open<ImportDialog, unknown, string | null>(
      ImportDialog,
      { size: 'dialog' },
    );
    const jobId = await firstValueFrom(ref.closed, { defaultValue: null });
    if (!jobId) return;
    this.toasts.show({
      message: 'Import started',
      tone: 'success',
      action: {
        label: 'View job',
        run: () => void this.router.navigate(['/jobs', jobId]),
      },
    });
  }
}
