import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { RnfToasts } from '@rn-forge/ng-tailwind';
import { Player } from '../../domain/player/player';
import { trackPlayerItem } from '../../domain/player/track-item';
import { ScanAction } from '../../domain/scan/scan-action';
import {
  Workspace,
  WorkspaceAction,
  WorkspaceEmptyLink,
} from '../../domain/workspace/workspace';
import { PageHero } from '../../shell/page-hero';
import { tracksSource } from './tracks-source';

/** The Songs page: the library's tracks in the workspace grid, read-only. */
@Component({
  selector: 'app-songs-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  imports: [PageHero, ScanAction, Workspace],
  template: `
    <app-page-hero title="Songs">
      <span heroMeta>Every indexed track</span>
      <app-scan-action heroActions (submitted)="scanStarted($event)" />
    </app-page-hero>
    <app-workspace
      class="min-h-0 flex-1 px-4 py-4 md:px-8 md:py-5"
      [source]="source"
      columns="library"
      emptyText="No tracks yet"
      [emptyLink]="emptyLink"
      [bulkActions]="bulkActions" />
  `,
})
export class SongsPage {
  private readonly player = inject(Player);
  private readonly router = inject(Router);
  private readonly toasts = inject(RnfToasts);
  protected readonly source = tracksSource;
  protected readonly bulkActions: readonly WorkspaceAction[] = [
    {
      id: 'play',
      label: (count) => `Play ${count}`,
      capability: () => ({ available: true }),
      run: (_targets, rows) => this.player.play(rows.map(trackPlayerItem)),
    },
  ];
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
