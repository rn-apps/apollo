import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { Router } from '@angular/router';
import { RnfButton, RnfModals, RnfToasts } from '@rn-forge/ng-tailwind';
import { firstValueFrom } from 'rxjs';
import { urlState } from '../../core/url-state';
import { Workspace, WorkspaceAction } from '../../domain/workspace/workspace';
import { PageHero } from '../../shell/page-hero';
import { InboxDiscard } from './discard';
import { ImportDialog } from './import-dialog';
import { inboxSource } from './inbox-source';

/** The Inbox page: the staged files in the workspace grid, and import into it. */
@Component({
  selector: 'app-inbox-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  imports: [PageHero, RnfButton, Workspace],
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
      searchPlaceholder="Search the inbox…"
      [emptyText]="searching() ? 'No files match' : 'Nothing waiting'"
      [emptyHint]="searching() ? null : hint" />
  `,
})
export class InboxPage {
  private readonly url = urlState();
  private readonly router = inject(Router);
  private readonly modals = inject(RnfModals);
  private readonly toasts = inject(RnfToasts);
  private readonly discard = inject(InboxDiscard);
  protected readonly actions: readonly WorkspaceAction[] = [
    {
      id: 'discard',
      label: (count) => `Discard ${count}`,
      variant: 'danger',
      capability: () => ({ available: true }),
      run: (targets) => void this.discard.run(targets),
    },
  ];
  protected readonly source = inboxSource;
  protected readonly hint =
    'Imported and downloaded files arrive here before they join the library';
  protected readonly searching = computed(
    () => (this.url.q() ?? '').trim() !== '',
  );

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
