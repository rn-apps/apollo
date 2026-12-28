import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { Router } from '@angular/router';
import {
  RnfButton,
  RnfModals,
  RnfSelectionChip,
  RnfToasts,
} from '@rn-forge/ng-tailwind';
import { urlState } from '../../core/url-state';
import { Viewport } from '../../core/viewport';
import { ScanAction } from '../../domain/scan/scan-action';
import { ExactFilters } from '../../domain/workspace/media-list';
import {
  Workspace,
  WorkspaceEmptyLink,
} from '../../domain/workspace/workspace';
import { PageHero } from '../../shell/page-hero';
import { QuickFilters } from './quick-filters';
import { QuickFiltersSheet } from './quick-filters-sheet';
import { tracksSource } from './tracks-source';

/** The Songs page: the library's tracks in the workspace grid, read-only. */
@Component({
  selector: 'app-songs-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  imports: [
    PageHero,
    QuickFilters,
    RnfButton,
    RnfSelectionChip,
    ScanAction,
    Workspace,
  ],
  template: `
    <app-page-hero title="Songs">
      <span heroMeta>Every indexed track</span>
      <app-scan-action heroActions (submitted)="scanStarted($event)" />
    </app-page-hero>
    <div class="flex min-h-0 flex-1">
      @if (wide()) {
        <app-quick-filters
          class="w-60 flex-none overflow-y-auto py-4 pl-4 pr-2 [scrollbar-width:thin] md:py-5 md:pl-8" />
      }
      <app-workspace
        class="min-h-0 min-w-0 flex-1 px-4 py-4 md:px-8 md:py-5"
        [source]="source"
        columns="library"
        [emptyText]="filtered() ? 'No tracks match' : 'No tracks yet'"
        [emptyLink]="filtered() ? null : emptyLink"
        [exact]="exact()">
        @if (!wide()) {
          <button
            workspaceBarStart
            type="button"
            rnfButton
            class="mr-3 flex-none"
            aria-haspopup="dialog"
            (click)="openQuickFilters()">
            {{ quickFiltersLabel() }}
          </button>
        }
        @if (url.genre(); as genre) {
          <rnf-selection-chip
            workspaceFilters
            [count]="1"
            [label]="'Genre: ' + genre"
            [clearLabel]="'Remove genre ' + genre"
            (cleared)="url.genre.set(null)" />
        }
        @if (url.artist(); as artist) {
          <rnf-selection-chip
            workspaceFilters
            [count]="1"
            [label]="'Artist: ' + artist"
            [clearLabel]="'Remove artist ' + artist"
            (cleared)="url.artist.set(null)" />
        }
      </app-workspace>
    </div>
  `,
})
export class SongsPage {
  private readonly router = inject(Router);
  private readonly toasts = inject(RnfToasts);
  private readonly modals = inject(RnfModals);
  protected readonly source = tracksSource;
  protected readonly wide = inject(Viewport).wide;
  protected readonly url = urlState();
  protected readonly exact = computed((): ExactFilters => {
    const genre = this.url.genre();
    const artist = this.url.artist();
    return { ...(genre && { genre }), ...(artist && { artist }) };
  });
  protected readonly quickFiltersLabel = computed(() => {
    const count = Object.keys(this.exact()).length;
    return count > 0 ? `Genres & artists (${count})` : 'Genres & artists';
  });
  protected readonly filtered = computed(
    () =>
      (this.url.q() ?? '').trim() !== '' ||
      Object.keys(this.exact()).length > 0,
  );
  protected readonly emptyLink: WorkspaceEmptyLink = {
    label: 'Scan the library on Jobs',
    href: '/jobs',
  };

  protected openQuickFilters(): void {
    this.modals.open(QuickFiltersSheet, { size: 'drawer', side: 'start' });
  }

  protected scanStarted(jobId: string): void {
    this.toasts.show({
      message: 'Scan started',
      tone: 'success',
      action: {
        label: 'View job',
        run: () => void this.router.navigate(['/jobs', jobId]),
      },
    });
  }
}
