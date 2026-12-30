import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
  signal,
} from '@angular/core';
import {
  RnfButton,
  RnfControl,
  RnfFileDrop,
  RnfFileRejection,
} from '@rn-forge/ng-tailwind';
import { Artwork } from '../media/artwork';
import { ArtworkSource, Capability } from '../media/media';

const MAX_BYTES = 10 * 1024 * 1024;

/** Shows a target's picture and emits the new one the user chooses; saves nothing. */
@Component({
  selector: 'app-artwork-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Artwork, RnfButton, RnfControl, RnfFileDrop],
  template: `
    <div class="flex flex-col gap-2">
      <app-artwork
        #art
        class="size-64 max-w-full"
        [url]="url()"
        [size]="256"
        fit="contain" />
      @if (art.empty()) {
        <p>No embedded artwork</p>
      }
      @if (disabled()) {
        <p>Save or discard your edits first.</p>
      }
      <rnf-file-drop
        accept="image/jpeg,image/png"
        [maxSize]="maxBytes"
        label="Drop a JPEG or PNG image here"
        buttonLabel="Replace artwork"
        [disabled]="disabled()"
        (fileAccepted)="accept($event)"
        (fileRejected)="reject($event)" />
      @if (rejection(); as rejection) {
        <p role="alert" data-testid="artwork-error">{{ rejection }}</p>
      }
      <form class="flex gap-2" (submit)="fetch($event)">
        <input
          rnfControl
          class="min-w-0 flex-1"
          aria-label="Artwork URL"
          placeholder="https://… image URL"
          [value]="text()"
          [disabled]="disabled() || !fromUrl().available"
          (input)="text.set($any($event.target).value)" />
        <button
          type="submit"
          rnfButton
          [disabled]="
            disabled() || !fromUrl().available || text().trim() === ''
          ">
          Fetch
        </button>
      </form>
      @if (!fromUrl().available) {
        <p>{{ fromUrl().reason }}</p>
      }
      @if (removable()) {
        <button
          type="button"
          rnfButton
          class="self-start"
          [disabled]="disabled() || art.empty()"
          (click)="remove()">
          Remove
        </button>
      }
    </div>
  `,
})
export class ArtworkPicker {
  readonly url = input.required<string | null>();
  readonly fromUrl = input.required<Capability>();
  readonly removable = input(true);
  readonly disabled = input(false);
  readonly picked = output<ArtworkSource>();

  protected readonly maxBytes = MAX_BYTES;
  protected readonly text = signal('');
  /** Why the last file was refused, until the next pick. */
  protected readonly rejection = signal<string | null>(null);

  protected accept(file: File): void {
    this.pick({ file });
  }

  protected reject({ reason }: RnfFileRejection): void {
    this.rejection.set(
      reason === 'size'
        ? 'Artwork must be at most 10 MB'
        : 'Only JPEG or PNG images',
    );
  }

  protected fetch(event: Event): void {
    event.preventDefault();
    const url = this.text().trim();
    if (url !== '') this.pick({ url });
  }

  protected remove(): void {
    this.pick(null);
  }

  private pick(source: ArtworkSource): void {
    this.rejection.set(null);
    this.picked.emit(source);
  }
}
