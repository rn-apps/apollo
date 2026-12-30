import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  viewChild,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { RnfButton, RnfModals, RnfToasts } from '@rn-forge/ng-tailwind';
import { firstValueFrom } from 'rxjs';
import { grouped } from '../../core/format';
import { LiveState } from '../../core/live/live-state';
import { urlState } from '../../core/url-state';
import {
  mediaCapabilities,
  WAITING_FOR_API,
} from '../../domain/media/capabilities';
import { Capability, MediaTarget } from '../../domain/media/media';
import { ExactFilters, MediaRow } from '../../domain/workspace/media-list';
import { Workspace, WorkspaceAction } from '../../domain/workspace/workspace';
import { PageHero } from '../../shell/page-hero';
import { InboxDiscard } from './discard';
import { DownloadDialog } from './download-dialog';
import { ImportDialog } from './import-dialog';
import { InboxFilters } from './inbox-filters';
import { createInboxSource } from './inbox-source';
import { Promotion } from './promotion';

const UNREADABLE: Capability = {
  available: false,
  reason: 'The file cannot be read',
};

/** The Inbox page: the staged files in the workspace grid, and import into it. */
@Component({
  selector: 'app-inbox-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  imports: [InboxFilters, PageHero, RnfButton, Workspace],
  template: `
    <app-page-hero title="Inbox">
      <span heroMeta>Files waiting to join the library</span>
      <div heroActions>
        <button
          type="button"
          rnfButton
          [variant]="selecting() ? 'secondary' : 'primary'"
          [disabled]="!download().available"
          [disabledReason]="download().reason"
          (click)="downloadUrl()">
          Download
        </button>
        <button type="button" rnfButton (click)="importPaths()">
          Import file or folder
        </button>
      </div>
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
  private readonly route = inject(ActivatedRoute);
  private readonly modals = inject(RnfModals);
  private readonly toasts = inject(RnfToasts);
  private readonly discard = inject(InboxDiscard);
  private readonly live = inject(LiveState);
  private readonly promotion = inject(Promotion);
  private readonly workspace = viewChild(Workspace);
  /** Whether files are selected; their actions then lead the page. */
  protected readonly selecting = computed(
    () => (this.workspace()?.selectionCount() ?? 0) > 0,
  );
  /** Whether the server can download, and why not. */
  protected readonly download = computed((): Capability => {
    const server = this.live.status()?.capabilities?.['download'];
    if (server?.available) return { available: true };
    return {
      available: false,
      reason: server ? (server.reason ?? undefined) : WAITING_FOR_API,
    };
  });
  /** The files a left review still holds, selected again. */
  protected readonly initialSelection: readonly MediaTarget[] = this.promotion
    .paths()
    .map((path) => ({ kind: 'inbox', path }));
  protected readonly actions: readonly WorkspaceAction[] = [
    {
      id: 'promote',
      label: (count) => `Promote ${grouped(count)}`,
      variant: 'primary',
      panelLabel: 'Promote',
      // Promotion needs what a tag write needs: `library_mutation`.
      capability: () => mediaCapabilities(this.live.status()).tags,
      panelCapability: (_target, row) => {
        const server = mediaCapabilities(this.live.status()).tags;
        if (!server.available) return server;
        if (row?.state === 'needs-tags') {
          return { available: false, reason: 'Add the missing tags first' };
        }
        return row?.state === 'unreadable' ? UNREADABLE : server;
      },
      run: (targets, rows) => this.review('/inbox/promote', targets, rows),
    },
    {
      id: 'parse',
      label: () => 'Parse tags',
      panelLabel: 'Parse tags',
      capability: () => ({ available: true }),
      panelCapability: (_target, row) =>
        row?.state === 'unreadable' ? UNREADABLE : { available: true },
      run: (targets, rows) => this.review('/inbox/parse', targets, rows),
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
    this.openAction();
  }

  /** Opens the dialog `?action=` asks for, once: the param is then dropped. */
  private openAction(): void {
    const action = this.route.snapshot.queryParamMap.get('action');
    if (action === null) return;
    if (action === 'import') void this.importPaths();
    if (action === 'download' && this.download().available) this.downloadUrl();
    void this.router.navigate([], {
      queryParams: { action: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** Opens a review page on the targets, in list order. */
  private review(
    url: string,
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
    void this.router.navigate([url]);
  }

  protected downloadUrl(): void {
    this.modals.open(DownloadDialog, { size: 'dialog' });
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
