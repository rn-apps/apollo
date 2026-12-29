import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { RnfButton } from '@rn-forge/ng-tailwind';
import { PageHero } from '../../shell/page-hero';
import { SettingsList } from './settings-list';
import { SystemStatus } from './system-status';

/** The settings page: the system status and the resolved settings. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHero, RnfButton, RouterLink, SettingsList, SystemStatus],
  selector: 'app-settings-page',
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <app-page-hero title="Settings">
      <span heroMeta
        >Resolved paths, external tools and what this host can do</span
      >
      <div heroActions>
        <a rnfButton routerLink="/settings/annotations">Annotations</a>
      </div>
    </app-page-hero>
    <div class="min-h-0 flex-1 overflow-auto px-4 py-4 md:px-8 md:py-5">
      <div class="flex flex-col gap-8">
        <app-system-status />
        <app-settings-list />
      </div>
    </div>
  `,
})
export class SettingsPage {}
