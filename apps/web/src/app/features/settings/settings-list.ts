import {
  ChangeDetectionStrategy,
  Component,
  computed,
  signal,
  OnInit,
} from '@angular/core';
import { RnfStateBlock, RnfStateHeading } from '@rn-forge/ng-tailwind';
import { problemMessage } from '@rn-forge/ng/core';
import { settingsGet, type SettingsOut } from '../../api/client';
import { MISSING } from '../../core/format';
import { PageCard } from '../../shell/page-card';

const PATHS = [
  ['config', 'Beets configuration'],
  ['beetsDb', 'Beets database'],
  ['apolloDb', 'Apollo database'],
  ['backups', 'Database backups'],
  ['logs', 'Logs'],
  ['inbox', 'Inbox'],
  ['trash', 'Trash'],
  ['cache', 'Cache'],
  ['work', 'Work'],
  ['reports', 'Reports'],
] as const;

const rows = (s: SettingsOut) =>
  [
    ['libraryRoot', 'Library folder', s.libraryRoot, 'APOLLO_LIBRARY_ROOT'],
    ['stateDir', 'State folder', s.stateDir, 'APOLLO_STATE_DIR'],
    [
      'musicXmlPath',
      'Music library XML',
      s.musicXmlPath ?? MISSING,
      'APOLLO_MUSIC_XML_PATH',
    ],
    ['bindHost', 'Bind address', s.bindHost, 'APOLLO_BIND_HOST'],
    [
      'appleRelocationVerified',
      'Apple relocation verified',
      s.appleRelocationVerified ? 'Yes' : 'No',
      'APOLLO_APPLE_RELOCATION_VERIFIED',
    ],
    [
      'jobHistoryLimit',
      'Jobs kept in history',
      s.jobHistoryLimit,
      'APOLLO_JOB_HISTORY_LIMIT',
    ],
  ].map(([id, label, value, variable]) => ({ id, label, value, variable }));

/** The settings apollo resolved at start, read-only. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RnfStateBlock, RnfStateHeading, PageCard],
  selector: 'app-settings-list',
  host: { class: 'block' },
  template: `
    <section class="flex flex-col gap-4">
      <h2 class="text-xl font-semibold">Settings</h2>
      @if (error() !== null) {
        <rnf-state-block tone="danger" live="assertive">
          <h2 rnfStateHeading>Could not load the settings</h2>
          <p>{{ message(error()) }}</p>
        </rnf-state-block>
      }
      @if (settings(); as s) {
        <app-page-card heading="Configuration">
          <p class="px-4 pb-3 text-sm text-muted">
            Change these in
            <code>.env</code>
            and restart apollo.
          </p>
          <table class="apollo-table">
            <thead>
              <tr>
                <th scope="col">Setting</th>
                <th scope="col">Value</th>
                <th scope="col">Variable</th>
              </tr>
            </thead>
            <tbody>
              @for (row of configured(); track row.id) {
                <tr [attr.data-testid]="'setting-' + row.id">
                  <th scope="row">{{ row.label }}</th>
                  <td class="font-mono">{{ row.value }}</td>
                  <td class="font-mono">{{ row.variable }}</td>
                </tr>
              }
            </tbody>
          </table>
        </app-page-card>
        <app-page-card heading="Folders and files">
          <p class="px-4 pb-3 text-sm text-muted">
            These sit in the state folder.
          </p>
          <table class="apollo-table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Path</th>
              </tr>
            </thead>
            <tbody>
              @for (path of paths; track path[0]) {
                <tr [attr.data-testid]="'path-' + path[0]">
                  <th scope="row">{{ path[1] }}</th>
                  <td class="font-mono">{{ s.paths[path[0]] }}</td>
                </tr>
              }
            </tbody>
          </table>
        </app-page-card>
        <app-page-card heading="File path template">
          <p class="px-4 pb-4 font-mono break-all">{{ s.pathTemplate }}</p>
        </app-page-card>
      }
    </section>
  `,
})
export class SettingsList implements OnInit {
  protected readonly settings = signal<SettingsOut | null>(null);
  protected readonly error = signal<unknown>(null);
  protected readonly configured = computed(() => {
    const settings = this.settings();
    return settings ? rows(settings) : [];
  });

  protected readonly message = problemMessage;
  protected readonly paths = PATHS;

  ngOnInit(): void {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      this.settings.set((await settingsGet({ throwOnError: true })).data);
    } catch (error) {
      this.error.set(error);
    }
  }
}
