import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  WritableSignal,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import {
  CommandRegistry,
  formatShortcut,
  injectInvalidation,
  problemMessage,
} from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfConfirm,
  RnfConfirmOptions,
  RnfModal,
  RnfModalActions,
  RnfModalTitle,
  RnfStateBlock,
  RnfStateHeading,
  RnfStatusBadge,
  RnfTab,
  RnfTabList,
  RnfTabPanel,
  RnfTabs,
  RnfTone,
  RnfTooltip,
} from '@rn-forge/ng-tailwind';
import { concat, firstValueFrom, of, switchMap } from 'rxjs';
import { QualityPipe } from '../../core/format';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { DryRunFlow } from '../dry-run/dry-run-flow';
import { Artwork } from '../media/artwork';
import {
  ApplyResult,
  Capabilities,
  MediaAdapter,
  MediaItem,
  MediaOp,
  MediaTarget,
  PATH_MISMATCH,
  Plan,
  ReplaceSource,
  TagValues,
  TrimRange,
} from '../media/media';
import { encodeTarget } from '../media/target-codec';
import { Player } from '../player/player';
import { MediaReplaceForm } from './replace-form';
import { MediaTagsForm } from './tags-form';
import { MediaTrimForm } from './trim-form';

/** What the media editor panel is opened with. */
export interface MediaEditorData {
  adapters: Record<MediaTarget['kind'], MediaAdapter>;
  list: readonly MediaTarget[];
  index: number;
  current: WritableSignal<MediaTarget | null>;
}

/** The confirm shown before edits are lost by a move or a close. */
export const DISCARD_CHANGES: RnfConfirmOptions = {
  title: 'Discard changes?',
  message: 'Your edits to this item will be lost.',
  confirmLabel: 'Discard',
  cancelLabel: 'Keep editing',
  tone: 'danger',
};

const PREVIOUS_SHORTCUT = '$mod+ArrowUp';
const NEXT_SHORTCUT = '$mod+ArrowDown';

const CHECK_BADGES: Record<
  MediaItem['check']['status'],
  { tone: RnfTone; label: string }
> = {
  ok: { tone: 'success', label: 'Checks pass' },
  warning: { tone: 'warning', label: 'Check warnings' },
  error: { tone: 'danger', label: 'Check errors' },
  unchecked: { tone: 'neutral', label: 'Not checked' },
};

const TABS: readonly { value: string; label: string; op: MediaOp }[] = [
  { value: 'tags', label: 'Tags', op: 'tags' },
  { value: 'artwork', label: 'Artwork', op: 'artwork' },
  { value: 'trim', label: 'Trim', op: 'trim' },
  { value: 'replace', label: 'Replace', op: 'replace' },
  { value: 'checks', label: 'Checks', op: 'check' },
];

/** What a save changes that no job reports, by the kind of its target. */
const SAVE_INVALIDATES: Record<MediaTarget['kind'], readonly ApolloKey[]> = {
  track: ['tracks', 'albums', 'facets', 'audit'],
  inbox: ['inbox', 'audit'],
};

/** The media editor's side panel: header and tabs for one target, with previous and next. */
@Component({
  selector: 'app-media-editor-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Artwork,
    MediaReplaceForm,
    MediaTagsForm,
    MediaTrimForm,
    QualityPipe,
    RnfButton,
    RnfModal,
    RnfModalActions,
    RnfModalTitle,
    RnfStateBlock,
    RnfStateHeading,
    RnfStatusBadge,
    RnfTab,
    RnfTabList,
    RnfTabPanel,
    RnfTabs,
    RnfTooltip,
  ],
  template: `
    <rnf-modal [dirty]="dirty()" [discard]="discard">
      <div ngProjectAs="[rnfModalTitle]" class="flex items-center gap-2">
        <h2 rnfModalTitle class="min-w-0 flex-1 truncate">
          {{ item()?.title }}
        </h2>
        @if (hasList) {
          <button
            #previousButton
            type="button"
            rnfButton
            size="sm"
            [disabled]="atStart()"
            [rnfTooltip]="previousTooltip"
            (click)="move(-1, $event.currentTarget)">
            Previous
          </button>
          <button
            #nextButton
            type="button"
            rnfButton
            size="sm"
            [disabled]="atEnd()"
            [rnfTooltip]="nextTooltip"
            (click)="move(1, $event.currentTarget)">
            Next
          </button>
        }
      </div>
      @if (item(); as item) {
        <div class="flex items-center gap-4">
          <app-artwork
            class="size-32 flex-none"
            [url]="item.artworkUrl"
            [size]="256" />
          <div class="flex flex-col gap-1">
            <p>{{ item.artist }}</p>
            <div class="flex gap-2">
              <rnf-status-badge
                tone="neutral"
                [label]="item.quality | quality" />
              <rnf-status-badge
                [tone]="checkBadge(item).tone"
                [label]="checkBadge(item).label" />
              @if (item.audioUrl !== null) {
                <button
                  type="button"
                  rnfButton
                  (click)="preview(item, item.audioUrl)">
                  {{ previewing() ? 'Pause preview' : 'Preview' }}
                </button>
              }
            </div>
          </div>
        </div>
      }
      <rnf-tabs [(selected)]="tab">
        <div rnfTabList ariaLabel="Editor sections">
          @for (t of tabs; track t.value) {
            <button
              rnfTab
              type="button"
              [value]="t.value"
              [disabled]="!caps()[t.op].available"
              [attr.cdkFocusInitial]="t.value === 'tags' ? '' : null"
              [rnfTooltip]="
                caps()[t.op].available ? null : caps()[t.op].reason
              ">
              {{ t.label }}
            </button>
          }
        </div>
        <div rnfTabPanel value="tags">
          @if (item(); as item) {
            <app-media-tags-form [item]="item" (changes)="edited($event)" />
          }
        </div>
        <div rnfTabPanel value="artwork"></div>
        <div rnfTabPanel value="trim">
          @if (item(); as item) {
            @if (dirty()) {
              <p>Save or discard your edits first.</p>
            }
            <app-media-trim-form
              [item]="item"
              [disabled]="dirty() || saving()"
              (trimmed)="trim($event)" />
          }
        </div>
        <div rnfTabPanel value="replace">
          @if (item(); as item) {
            @if (dirty()) {
              <p>Save or discard your edits first.</p>
            }
            <app-media-replace-form
              [item]="item"
              [adapter]="adapter()"
              [disabled]="dirty() || saving()"
              (replaced)="replace($event)" />
          }
        </div>
        <div rnfTabPanel value="checks">
          @if (item(); as item) {
            @if (item.check.issues.length === 0) {
              <p>No check issues</p>
            } @else {
              <ul>
                @for (issue of item.check.issues; track $index) {
                  <li>{{ issue.message }}</li>
                }
              </ul>
            }
            @if (pathMismatch()) {
              <button
                type="button"
                rnfButton
                [disabled]="!caps().tags.available || dirty() || saving()"
                [disabledReason]="actionReason('tags')"
                (click)="fromPath()">
                Update tags from path
              </button>
            }
          }
        </div>
      </rnf-tabs>
      @if (failure(); as failure) {
        <rnf-state-block tone="danger" live="assertive">
          <h3 rnfStateHeading>Could not save</h3>
          <p data-testid="editor-error">{{ message(failure.error) }}</p>
        </rnf-state-block>
      }
      <div rnfModalActions class="flex gap-2">
        <button type="button" rnfButton (click)="close()">Close</button>
        <button
          type="button"
          rnfButton
          [disabled]="!caps().clean.available || dirty() || saving()"
          [disabledReason]="actionReason('clean')"
          (click)="clean()">
          Clean tags
        </button>
        <button
          type="button"
          rnfButton
          variant="primary"
          [disabled]="!caps().tags.available || !dirty() || saving()"
          [disabledReason]="caps().tags.available ? null : caps().tags.reason"
          (click)="save()">
          Save
        </button>
        @if (hasList) {
          <button
            type="button"
            rnfButton
            [disabled]="
              !caps().tags.available || !dirty() || saving() || atEnd()
            "
            [disabledReason]="saveAndNextReason()"
            (click)="saveAndNext()">
            Save and next
          </button>
        }
      </div>
    </rnf-modal>
  `,
})
export class MediaEditorPanel {
  private readonly data = inject<MediaEditorData>(DIALOG_DATA);
  private readonly ref = inject<DialogRef<void>>(DialogRef);
  private readonly confirm = inject(RnfConfirm);
  private readonly flow = inject(DryRunFlow);
  private readonly invalidation = injectInvalidation<ApolloKey>();
  private readonly player = inject(Player);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly previousButton = viewChild<
    string,
    ElementRef<HTMLButtonElement>
  >('previousButton', { read: ElementRef });
  private readonly nextButton = viewChild<
    string,
    ElementRef<HTMLButtonElement>
  >('nextButton', { read: ElementRef });

  protected readonly hasList = this.data.list.length > 1;
  protected readonly previousTooltip = `Previous item (${formatShortcut(PREVIOUS_SHORTCUT)})`;
  protected readonly nextTooltip = `Next item (${formatShortcut(NEXT_SHORTCUT)})`;
  protected readonly discard = DISCARD_CHANGES;
  protected readonly tabs = TABS;
  protected readonly tab = signal<string>('tags');
  private readonly index = signal(this.data.index);
  private readonly target = computed(() => this.data.list[this.index()]);
  protected readonly atStart = computed(() => this.index() === 0);
  protected readonly atEnd = computed(
    () => this.index() === this.data.list.length - 1,
  );
  protected readonly caps = computed<Capabilities>(() => {
    const t = this.target();
    return this.data.adapters[t.kind].capabilities(t)();
  });
  protected readonly adapter = computed(
    () => this.data.adapters[this.target().kind],
  );
  private confirming = false;
  /** The item whose first field takes the focus once it has rendered. */
  private readonly focusing = signal<MediaTarget | null>(null);

  /** Whether the panel holds edits that a move or close would lose; the tags form sets it. */
  readonly dirty = signal(false);
  private readonly changes = signal<TagValues>({});
  private readonly reload = signal(0);
  protected readonly saving = signal(false);
  /** The last preview or apply error, until the next attempt or item. */
  protected readonly failure = signal<{ error: unknown } | null>(null);
  protected readonly message = problemMessage;

  protected readonly item = toSignal(
    toObservable(
      computed(() => ({ target: this.target(), n: this.reload() })),
    ).pipe(
      switchMap(({ target: t }) =>
        concat(of(null), this.data.adapters[t.kind].load(t)),
      ),
    ),
    { initialValue: null },
  );

  /** Whether the player is playing the open item. */
  protected readonly previewing = computed(
    () =>
      this.player.playing() &&
      this.player.current()?.key === encodeTarget(this.target()),
  );

  constructor() {
    const registry = inject(CommandRegistry);
    const destroyRef = inject(DestroyRef);
    const opts = { allowInEditable: true };
    registry.registerShortcut(
      NEXT_SHORTCUT,
      () => void this.move(1, this.focusedNavButton()),
      opts,
      destroyRef,
    );
    registry.registerShortcut(
      PREVIOUS_SHORTCUT,
      () => void this.move(-1, this.focusedNavButton()),
      opts,
      destroyRef,
    );
    effect(() => {
      const op = TABS.find((t) => t.value === this.tab())?.op;
      if (op !== undefined && op !== 'tags' && !this.caps()[op].available) {
        this.tab.set('tags');
      }
    });
    effect(() => {
      const wanted = this.focusing();
      const item = this.item();
      if (!wanted || !item) return;
      if (encodeTarget(item.target) !== encodeTarget(wanted)) return;
      this.focusing.set(null);
      this.focusFirstField();
    });
  }

  protected readonly pathMismatch = computed(
    () =>
      this.item()?.check.issues.some((i) => i.code === PATH_MISMATCH) ?? false,
  );

  /** The reason a clean or tags-from-path action is disabled, or null. */
  protected actionReason(op: 'clean' | 'tags'): string | null {
    const cap = this.caps()[op];
    if (!cap.available) return cap.reason ?? null;
    return this.dirty() ? 'Save or discard your edits first.' : null;
  }

  /** The reason Save and next is disabled, or null. */
  protected saveAndNextReason(): string | null {
    if (this.atEnd()) return 'This is the last item';
    const cap = this.caps().tags;
    return cap.available ? null : (cap.reason ?? null);
  }

  protected checkBadge(item: MediaItem): { tone: RnfTone; label: string } {
    return CHECK_BADGES[item.check.status];
  }

  /** Plays the item, or toggles it when the player already holds it. */
  protected preview(item: MediaItem, src: string): void {
    const key = encodeTarget(item.target);
    if (this.player.current()?.key === key) {
      this.player.toggle();
      return;
    }
    const { title, artist, artworkUrl } = item;
    this.player.play([{ key, title, artist, src, artworkSrc: artworkUrl }]);
  }

  protected edited(changes: TagValues): void {
    this.changes.set(changes);
    this.dirty.set(Object.keys(changes).length > 0);
  }

  protected save(after?: () => void): Promise<void> {
    const target = this.target();
    const adapter = this.data.adapters[target.kind];
    const changes = this.changes();
    return this.apply(
      'Save tags',
      () => firstValueFrom(adapter.saveTags(target, changes, true)),
      (token) =>
        firstValueFrom(adapter.saveTags(target, changes, false, token)),
      after,
    );
  }

  protected saveAndNext(): Promise<void> {
    const from = this.index();
    return this.save(() => {
      // A move made while the save ran decides.
      if (this.index() === from) void this.moveToFirstField();
    });
  }

  private async moveToFirstField(): Promise<void> {
    this.tab.set('tags');
    await this.move(1);
    this.focusing.set(this.target());
  }

  protected clean(): Promise<void> {
    const target = this.target();
    const adapter = this.data.adapters[target.kind];
    return this.apply(
      'Clean tags',
      () => firstValueFrom(adapter.cleanTags(target, true)),
      (token) => firstValueFrom(adapter.cleanTags(target, false, token)),
    );
  }

  protected fromPath(): Promise<void> {
    const target = this.target();
    const adapter = this.data.adapters[target.kind];
    return this.apply(
      'Update tags from path',
      () => firstValueFrom(adapter.tagsFromPath(target, true)),
      (token) => firstValueFrom(adapter.tagsFromPath(target, false, token)),
    );
  }

  protected trim(range: TrimRange): Promise<void> {
    const target = this.target();
    const adapter = this.data.adapters[target.kind];
    return this.apply(
      'Trim',
      () => firstValueFrom(adapter.trim(target, range, true)),
      (token) => firstValueFrom(adapter.trim(target, range, false, token)),
    );
  }

  protected replace(source: ReplaceSource): Promise<void> {
    const target = this.target();
    const adapter = this.data.adapters[target.kind];
    return this.apply(
      'Replace',
      () => firstValueFrom(adapter.replace(target, source, true)),
      (token) => firstValueFrom(adapter.replace(target, source, false, token)),
    );
  }

  private async apply(
    title: string,
    preview: () => Promise<Plan>,
    apply: (token: string) => Promise<ApplyResult>,
    after = (): void => this.reload.update((n) => n + 1),
  ): Promise<void> {
    const { kind } = this.target();
    this.saving.set(true);
    this.failure.set(null);
    try {
      const result = await this.flow.run({ title, preview, apply });
      if (result !== null) {
        // A job invalidates when it ends; a batch has no job.
        if (!('jobId' in result)) {
          this.invalidation.invalidate(...SAVE_INVALIDATES[kind]);
        }
        this.clear();
        after();
      }
    } catch (error) {
      this.failure.set({ error });
    } finally {
      this.saving.set(false);
    }
  }

  private clear(): void {
    this.changes.set({});
    this.dirty.set(false);
  }

  private async guard(): Promise<boolean> {
    if (!this.dirty()) return true;
    if (this.confirming) return false;
    this.confirming = true;
    try {
      return await this.confirm.ask(DISCARD_CHANGES);
    } finally {
      this.confirming = false;
    }
  }

  private navButtons(): HTMLButtonElement[] {
    return [this.previousButton(), this.nextButton()].flatMap((ref) =>
      ref ? [ref.nativeElement] : [],
    );
  }

  private focusedNavButton(): HTMLButtonElement | undefined {
    return this.navButtons().find((b) => b === document.activeElement);
  }

  /** Focuses the button used for a move, or the other one once that is disabled. */
  private keepFocus(pressed: EventTarget): void {
    afterNextRender(
      () => {
        const buttons = this.navButtons();
        const used = buttons.find((b) => b === pressed);
        const next = used?.disabled ? buttons.find((b) => b !== used) : used;
        next?.focus();
      },
      { injector: this.injector },
    );
  }

  private focusFirstField(): void {
    afterNextRender(
      () => {
        this.host.nativeElement
          .querySelector<HTMLElement>(
            'app-media-tags-form :is(input, select, textarea):not([readonly], :disabled)',
          )
          ?.focus();
      },
      { injector: this.injector },
    );
  }

  /** Moves by one item; `pressed` is the previous or next button to keep focus on. */
  protected async move(
    step: 1 | -1,
    pressed?: EventTarget | null,
  ): Promise<void> {
    if (this.confirming) return;
    const next = this.index() + step;
    if (next < 0 || next >= this.data.list.length) return;
    if (!(await this.guard())) return;
    this.focusing.set(null);
    this.index.set(next);
    this.data.current.set(this.data.list[next]);
    this.clear();
    this.failure.set(null);
    if (pressed) this.keepFocus(pressed);
  }

  protected async close(): Promise<void> {
    if (this.confirming) return;
    if (await this.guard()) this.ref.close();
  }
}
