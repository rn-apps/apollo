import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { urlState } from '../../core/url-state';
import { Workspace } from '../../domain/workspace/workspace';
import { PageHero } from '../../shell/page-hero';
import { inboxSource } from './inbox-source';

/** The Inbox page: the staged files in the workspace grid, read-only. */
@Component({
  selector: 'app-inbox-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  imports: [PageHero, Workspace],
  template: `
    <app-page-hero title="Inbox">
      <span heroMeta>Files waiting to join the library</span>
    </app-page-hero>
    <app-workspace
      class="min-h-0 flex-1 px-4 py-4 md:px-8 md:py-5"
      [source]="source"
      columns="inbox"
      searchPlaceholder="Search the inbox…"
      [emptyText]="searching() ? 'No files match' : 'Nothing waiting'"
      [emptyHint]="searching() ? null : hint"
      [hiddenActions]="['edit']" />
  `,
})
export class InboxPage {
  private readonly url = urlState();
  protected readonly source = inboxSource;
  protected readonly hint =
    'Imported and downloaded files arrive here before they join the library';
  protected readonly searching = computed(
    () => (this.url.q() ?? '').trim() !== '',
  );
}
