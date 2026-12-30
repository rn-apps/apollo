import { DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  RnfButton,
  RnfControl,
  RnfField,
  RnfModal,
  RnfModalActions,
  RnfModalTitle,
} from '@rn-forge/ng-tailwind';

/** Asks for a new playlist's name; closes with it, trimmed, or with null. */
@Component({
  selector: 'app-new-playlist-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RnfButton,
    RnfControl,
    RnfField,
    RnfModal,
    RnfModalActions,
    RnfModalTitle,
  ],
  template: `
    <rnf-modal>
      <h2 rnfModalTitle>New playlist</h2>
      <form id="new-playlist-form" (submit)="create($event)">
        <rnf-field label="Name">
          <input
            rnfControl
            cdkFocusInitial
            class="w-full"
            [value]="name()"
            (input)="name.set($any($event.target).value)" />
        </rnf-field>
      </form>
      <div rnfModalActions class="flex gap-2">
        <button type="button" rnfButton (click)="ref.close(null)">
          Cancel
        </button>
        <button
          type="submit"
          form="new-playlist-form"
          rnfButton
          variant="primary"
          [disabled]="blank()">
          Create
        </button>
      </div>
    </rnf-modal>
  `,
})
export class NewPlaylistDialog {
  protected readonly ref = inject<DialogRef<string | null>>(DialogRef);
  protected readonly name = signal('');
  protected readonly blank = computed(() => this.name().trim() === '');

  protected create(event: Event): void {
    event.preventDefault();
    if (!this.blank()) this.ref.close(this.name().trim());
  }
}
