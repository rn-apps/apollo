import {
  ChangeDetectionStrategy,
  Component,
  computed,
  signal,
} from '@angular/core';
import { RnfStateBlock, RnfStateHeading } from '@rn-forge/ng-tailwind';
import { problemMessage } from '@rn-forge/ng/core';
import { settingsGet, type SettingsOut } from '../../api/client';
import { MISSING } from '../../core/format';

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
  imports: [RnfStateBlock, RnfStateHeading],
  selector: 'app-settings-list',
  host: { class: 'mt-8 block' },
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
        <p>
          Change these in
          <code>.env</code>
          and restart apollo.
        </p>
        <table class="self-start text-left">
          <thead>
            <tr>
              <th scope="col" class="pr-6">Setting</th>
              <th scope="col" class="pr-6">Value</th>
              <th scope="col">Variable</th>
            </tr>
          </thead>
          <tbody>
            @for (row of configured(); track row.id) {
              <tr [attr.data-testid]="'setting-' + row.id">
                <th scope="row" class="pr-6 font-normal">{{ row.label }}</th>
                <td class="pr-6 break-all">{{ row.value }}</td>
                <td class="font-mono break-all">{{ row.variable }}</td>
              </tr>
            }
          </tbody>
        </table>
        <h3 class="font-semibold">Folders and files</h3>
        <table class="self-start text-left">
          <thead>
            <tr>
              <th scope="col" class="pr-6">Name</th>
              <th scope="col">Path</th>
            </tr>
          </thead>
          <tbody>
            @for (path of paths; track path[0]) {
              <tr [attr.data-testid]="'path-' + path[0]">
                <th scope="row" class="pr-6 font-normal">{{ path[1] }}</th>
                <td class="break-all">{{ s.paths[path[0]] }}</td>
              </tr>
            }
          </tbody>
        </table>
        <p class="text-muted">These sit in the state folder.</p>
        <h3 class="font-semibold">File path template</h3>
        <p class="font-mono break-all">{{ s.pathTemplate }}</p>
      }
    </section>
  `,
})
export class SettingsList {
  protected readonly settings = signal<SettingsOut | null>(null);
  protected readonly error = signal<unknown>(null);
  protected readonly configured = computed(() => {
    const settings = this.settings();
    return settings ? rows(settings) : [];
  });

  protected readonly message = problemMessage;
  protected readonly paths = PATHS;

  constructor() {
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
