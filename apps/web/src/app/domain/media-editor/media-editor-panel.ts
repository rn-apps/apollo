import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  WritableSignal,
  computed,
  inject,
  signal,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { CommandRegistry } from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfConfirm,
  RnfConfirmOptions,
  RnfModal,
  RnfModalActions,
  RnfModalTitle,
  RnfStatusBadge,
  RnfTab,
  RnfTabList,
  RnfTabPanel,
  RnfTabs,
  RnfTone,
} from '@rn-forge/ng-tailwind';
import { concat, of, switchMap } from 'rxjs';
import { QualityPipe } from '../../core/format';
import { MediaAdapter, MediaItem, MediaTarget } from '../media/media';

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

const CHECK_BADGES: Record<
  MediaItem['check']['status'],
  { tone: RnfTone; label: string }
> = {
  ok: { tone: 'success', label: 'Checks pass' },
  warning: { tone: 'warning', label: 'Check warnings' },
  error: { tone: 'danger', label: 'Check errors' },
  unchecked: { tone: 'neutral', label: 'Not checked' },
};

/** The media editor's side panel: header and tabs for one target, with previous and next. */
@Component({
  selector: 'app-media-editor-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    QualityPipe,
    RnfButton,
    RnfModal,
    RnfModalActions,
    RnfModalTitle,
    RnfStatusBadge,
    RnfTab,
    RnfTabList,
    RnfTabPanel,
    RnfTabs,
  ],
  template: `
    <rnf-modal [dirty]="dirty()" [discard]="discard">
      <h2 rnfModalTitle>{{ item()?.title }}</h2>
      @if (item(); as item) {
        <div class="flex items-center gap-4">
          @if (item.artworkUrl !== null) {
            <img [src]="item.artworkUrl" alt="" width="64" height="64" />
          }
          <div class="flex flex-col gap-1">
            <p>{{ item.artist }}</p>
            <div class="flex gap-2">
              <rnf-status-badge
                tone="neutral"
                [label]="item.quality | quality" />
              <rnf-status-badge
                [tone]="checkBadge(item).tone"
                [label]="checkBadge(item).label" />
            </div>
          </div>
        </div>
      }
      <rnf-tabs [(selected)]="tab">
        <div rnfTabList ariaLabel="Editor sections">
          <button rnfTab type="button" value="tags">Tags</button>
          <button rnfTab type="button" value="artwork">Artwork</button>
          <button rnfTab type="button" value="trim">Trim</button>
          <button rnfTab type="button" value="replace">Replace</button>
          <button rnfTab type="button" value="checks">Checks</button>
        </div>
        <div rnfTabPanel value="tags"></div>
        <div rnfTabPanel value="artwork"></div>
        <div rnfTabPanel value="trim"></div>
        <div rnfTabPanel value="replace"></div>
        <div rnfTabPanel value="checks"></div>
      </rnf-tabs>
      <div rnfModalActions>
        <button type="button" rnfButton (click)="close()">Close</button>
      </div>
    </rnf-modal>
  `,
})
export class MediaEditorPanel {
  private readonly data = inject<MediaEditorData>(DIALOG_DATA);
  private readonly ref = inject<DialogRef<void>>(DialogRef);
  private readonly confirm = inject(RnfConfirm);

  protected readonly discard = DISCARD_CHANGES;
  protected readonly tab = signal<string>('tags');
  private readonly index = signal(this.data.index);
  private readonly target = computed(() => this.data.list[this.index()]);
  private confirming = false;

  /** Whether the panel holds edits that a move or close would lose; the tags form sets it. */
  readonly dirty = signal(false);

  protected readonly item = toSignal(
    toObservable(this.target).pipe(
      switchMap((t) => concat(of(null), this.data.adapters[t.kind].load(t))),
    ),
    { initialValue: null },
  );

  constructor() {
    const registry = inject(CommandRegistry);
    const destroyRef = inject(DestroyRef);
    const opts = { allowInEditable: true };
    registry.registerShortcut(
      '$mod+ArrowDown',
      () => void this.move(1),
      opts,
      destroyRef,
    );
    registry.registerShortcut(
      '$mod+ArrowUp',
      () => void this.move(-1),
      opts,
      destroyRef,
    );
  }

  protected checkBadge(item: MediaItem): { tone: RnfTone; label: string } {
    return CHECK_BADGES[item.check.status];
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

  private async move(step: 1 | -1): Promise<void> {
    if (this.confirming) return;
    const next = this.index() + step;
    if (next < 0 || next >= this.data.list.length) return;
    if (!(await this.guard())) return;
    this.index.set(next);
    this.data.current.set(this.data.list[next]);
    this.dirty.set(false);
  }

  protected async close(): Promise<void> {
    if (this.confirming) return;
    if (await this.guard()) this.ref.close();
  }
}
