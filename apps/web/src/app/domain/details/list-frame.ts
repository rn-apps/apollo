import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { injectInvalidation } from '@rn-forge/ng/core';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { Viewport } from '../../core/viewport';
import { MediaEditor } from '../media-editor/media-editor';
import { EditorTarget } from '../media/media';
import { DetailsAction, ItemTarget } from './details';
import { DetailsPanel } from './details-panel';

/** What changing an item of each kind invalidates. */
const KEYS: Record<ItemTarget['kind'], ApolloKey> = {
  track: 'tracks',
  inbox: 'inbox',
  album: 'albums',
  facet: 'facets',
};

/** A grid with the details panel beside it; owns what a click, a double-click and Enter do. */
@Component({
  selector: 'app-list-frame',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 min-w-0 gap-4' },
  imports: [DetailsPanel],
  template: `
    <ng-content />
    @if (showing()) {
      <app-details-panel
        class="w-72 flex-none overflow-y-auto"
        [target]="focused()"
        [facts]="facts()"
        [hidden]="hidden()"
        [version]="version()"
        (played)="played.emit($event)"
        (opened)="opened.emit($event)"
        (edited)="edit($event)" />
    }
  `,
})
export class ListFrame {
  /** Whether the page has a panel at all. */
  readonly panel = input(true);
  /** Whether the page's items can be edited. */
  readonly drawer = input(true);
  readonly facts = input<readonly string[] | null>(null);
  /** What the drawer's previous and next walk. */
  readonly siblings = input<readonly EditorTarget[]>([]);

  /** A target whose page the page component navigates to. */
  readonly opened = output<ItemTarget>();
  /** A target to play. */
  readonly played = output<ItemTarget>();

  private readonly layout = inject(Viewport).layout;
  private readonly editor = inject(MediaEditor, { optional: true });
  private readonly invalidation = injectInvalidation<ApolloKey>();

  readonly showing = computed(() => this.panel() && this.layout() === 'full');
  /** For the grid's `rowClick`. */
  readonly rowClick = computed(() => (this.showing() ? 'focus' : 'activate'));

  protected readonly focused = signal<ItemTarget | null>(null);
  protected readonly hidden = computed<readonly DetailsAction[]>(() => {
    const target = this.focused();
    return target && !this.editable(target) ? ['edit'] : [];
  });
  protected readonly version = computed(() => {
    const target = this.focused();
    return target ? this.invalidation.version(KEYS[target.kind]) : 0;
  });

  /** The grid's focused row changed. */
  show(target: ItemTarget | null): void {
    this.focused.set(target);
  }

  /** A double-click or Enter, or the tap where there is no panel. */
  activate(target: ItemTarget): void {
    if (target.kind === 'album' && !this.showing()) this.opened.emit(target);
    else if (this.editable(target)) this.edit(target);
    else this.opened.emit(target);
  }

  protected edit(target: ItemTarget): void {
    if (!this.editable(target)) return;
    void this.editor?.open(target, this.siblings());
  }

  private editable(target: ItemTarget): target is EditorTarget {
    return this.drawer() && this.editor !== null && target.kind !== 'facet';
  }
}
