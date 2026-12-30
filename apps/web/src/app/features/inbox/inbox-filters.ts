import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import {
  RnfButton,
  RnfMenu,
  RnfMenuGroup,
  RnfMenuItemRadio,
  RnfMenuTrigger,
  RnfSegmentedControl,
} from '@rn-forge/ng-tailwind';
import { urlState } from '../../core/url-state';
import {
  InboxCounts,
  knownState,
  REQUIRED_TAGS,
  requiredTag,
} from './inbox-source';

/** The inbox's State and Missing filters; the URL owns `state` and `missing`. */
@Component({
  selector: 'app-inbox-filters',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-wrap items-center gap-2' },
  imports: [
    RnfButton,
    RnfMenu,
    RnfMenuGroup,
    RnfMenuItemRadio,
    RnfMenuTrigger,
    RnfSegmentedControl,
  ],
  template: `
    <rnf-segmented-control
      label="State"
      [options]="states()"
      [value]="state()"
      (valueChange)="chooseState($event)" />
    <button type="button" rnfButton [rnfMenuTriggerFor]="menu">
      {{ missing() ? 'Missing: ' + missing()!.label : 'Missing' }}
    </button>
    <ng-template #menu>
      <rnf-menu label="Missing">
        <rnf-menu-group label="Field">
          <button
            type="button"
            rnfMenuItemRadio
            [checked]="missing() === null"
            (triggered)="chooseMissing(null)">
            Any
          </button>
          @for (tag of tags(); track tag.key) {
            <button
              type="button"
              rnfMenuItemRadio
              [checked]="missing()?.key === tag.key"
              (triggered)="chooseMissing(tag.key)">
              {{ tag.label }}
              <span class="ml-auto pl-3 text-muted">{{ tag.count }}</span>
            </button>
          }
        </rnf-menu-group>
      </rnf-menu>
    </ng-template>
  `,
})
export class InboxFilters {
  /** Null until the list has answered. */
  readonly counts = input.required<InboxCounts | null>();

  private readonly url = urlState();

  /** The URL's state; a value the API does not know counts as All. */
  protected readonly state = computed(
    () => knownState(this.url.state()) ?? 'all',
  );
  protected readonly missing = computed(() => requiredTag(this.url.missing()));

  protected readonly states = computed(() => {
    const states = this.counts()?.states;
    const count = (key: string) => (states ? (states[key] ?? 0) : null);
    const ready = count('ready');
    const needs = count('needs-tags');
    const all =
      states === undefined
        ? null
        : (ready ?? 0) + (needs ?? 0) + (count('unreadable') ?? 0);
    const option = (value: string, label: string, total: number | null) => ({
      value,
      label,
      ...(total !== null && { count: String(total) }),
    });
    return [
      option('all', 'All', all),
      option('ready', 'Ready', ready),
      option('needs-tags', 'Needs tags', needs),
    ];
  });

  protected readonly tags = computed(() => {
    const missing = this.counts()?.missing;
    return REQUIRED_TAGS.map((tag) => ({
      ...tag,
      count: missing ? (missing[tag.key] ?? 0) : null,
    }));
  });

  protected chooseState(state: string): void {
    this.url.state.set(state === 'all' ? null : state);
    // No file is both ready and missing a field.
    if (state === 'ready') this.url.missing.set(null);
  }

  protected chooseMissing(key: string | null): void {
    this.url.missing.set(key);
    if (key !== null && this.url.state() === 'ready') this.url.state.set(null);
  }
}
