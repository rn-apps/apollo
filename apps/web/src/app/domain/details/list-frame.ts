import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  Renderer2,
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

/** Keys that do not move the grid's focused row, so they leave a pinned panel alone. */
const STILL_KEYS = new Set([' ', 'Tab', 'Shift', 'Meta', 'Control', 'Alt']);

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
        class="w-72 flex-none overflow-y-auto rounded border border-border bg-surface-1 p-3 [scrollbar-width:thin]"
        [target]="current()"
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

  private readonly focused = signal<ItemTarget | null>(null);
  /** What the panel keeps showing while a checkbox moves the grid's focus. */
  private readonly pinned = signal<{ target: ItemTarget | null } | null>(null);
  /** The panel's target. */
  protected readonly current = computed(() => {
    const pinned = this.pinned();
    return pinned ? pinned.target : this.focused();
  });
  protected readonly hidden = computed<readonly DetailsAction[]>(() => {
    const target = this.current();
    return target && !this.editable(target) ? ['edit'] : [];
  });
  protected readonly version = computed(() => {
    const target = this.current();
    return target ? this.invalidation.version(KEYS[target.kind]) : 0;
  });

  constructor() {
    const host: HTMLElement = inject(ElementRef).nativeElement;
    const renderer = inject(Renderer2);
    // Capture: the grid's checkbox cell stops its click from bubbling, and
    // the panel must be pinned before the grid focuses the row.
    const stop = [
      renderer.listen(host, 'click', (e: MouseEvent) => this.onClick(e), {
        capture: true,
      }),
      renderer.listen(host, 'keydown', (e: KeyboardEvent) => this.onKey(e), {
        capture: true,
      }),
    ];
    inject(DestroyRef).onDestroy(() => stop.forEach((off) => off()));
  }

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

  private onClick(event: MouseEvent): void {
    const cell = (event.target as Element).closest('[role=gridcell]');
    if (!cell) return;
    const checks = cell.querySelector('input[type=checkbox]') !== null;
    this.pinned.set(checks ? { target: this.current() } : null);
  }

  private onKey(event: KeyboardEvent): void {
    const inGrid = (event.target as Element).closest('rnf-grid') !== null;
    if (inGrid && !STILL_KEYS.has(event.key)) this.pinned.set(null);
  }

  protected edit(target: ItemTarget): void {
    if (!this.editable(target)) return;
    void this.editor?.open(target, this.siblings());
  }

  private editable(target: ItemTarget): target is EditorTarget {
    return this.drawer() && this.editor !== null && target.kind !== 'facet';
  }
}
