import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { Router } from '@angular/router';
import { RnfToasts } from '@rn-forge/ng-tailwind';
import { urlState } from '../../core/url-state';
import { Viewport } from '../../core/viewport';
import { ScanAction } from '../../domain/scan/scan-action';
import {
  Workspace,
  WorkspaceEmptyLink,
} from '../../domain/workspace/workspace';
import { PageHero } from '../../shell/page-hero';
import { QuickFilters } from './quick-filters';
import { tracksSource } from './tracks-source';

/** The Songs page: the library's tracks in the workspace grid, read-only. */
@Component({
  selector: 'app-songs-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  imports: [PageHero, QuickFilters, ScanAction, Workspace],
  template: `
    <app-page-hero title="Songs">
      <span heroMeta>Every indexed track</span>
      <app-scan-action heroActions (submitted)="scanStarted($event)" />
    </app-page-hero>
    <div class="flex min-h-0 flex-1">
      @if (wide()) {
        <app-quick-filters
          class="relative w-60 flex-none overflow-y-auto py-4 pl-4 pr-2 [scrollbar-width:thin] md:py-5 md:pl-8" />
      }
      <app-workspace
        class="min-h-0 min-w-0 flex-1 px-4 py-4 md:px-8 md:py-5"
        [source]="source"
        columns="library"
        [emptyText]="filtered() ? 'No tracks match' : 'No tracks yet'"
        [emptyLink]="filtered() ? null : emptyLink"
        [exactFilters]="['genre', 'artist']" />
    </div>
  `,
})
export class SongsPage {
  private readonly router = inject(Router);
  private readonly toasts = inject(RnfToasts);
  protected readonly source = tracksSource;
  protected readonly wide = inject(Viewport).wide;
  protected readonly url = urlState();
  protected readonly filtered = computed(
    () =>
      (this.url.q() ?? '').trim() !== '' ||
      !!this.url.genre()?.trim() ||
      !!this.url.artist()?.trim(),
  );
  protected readonly emptyLink: WorkspaceEmptyLink = {
    label: 'Scan the library on Jobs',
    href: '/jobs',
  };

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
