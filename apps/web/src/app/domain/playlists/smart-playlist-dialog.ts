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
import { checkQuery, QueryCheck } from './query-check';

/** What the dialog closes with, both trimmed. */
export interface SmartPlaylistDraft {
  name: string;
  query: string;
}

/** Asks for a smart playlist's name and query; closes with them once the query checks out. */
@Component({
  selector: 'app-smart-playlist-dialog',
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
      <h2 rnfModalTitle>New smart playlist</h2>
      <form
        id="smart-playlist-form"
        class="flex flex-col gap-3"
        (submit)="create($event)">
        <rnf-field label="Name">
          <input
            rnfControl
            cdkFocusInitial
            class="w-full"
            [value]="name()"
            (input)="name.set($any($event.target).value)" />
        </rnf-field>
        <rnf-field
          label="Conditions"
          hint="Use the same beets query syntax as Library search.">
          <input
            rnfControl
            class="w-full font-data"
            placeholder="genres:jazz year:2000.."
            [value]="query()"
            (input)="query.set($any($event.target).value)" />
        </rnf-field>
        @if (shown(); as check) {
          <p role="status" [class]="check.valid ? 'text-muted' : ''">
            {{ check.message }}
          </p>
        }
      </form>
      <div rnfModalActions class="flex gap-2">
        <button type="button" rnfButton (click)="validate()">Validate</button>
        <button type="button" rnfButton (click)="ref.close(null)">
          Cancel
        </button>
        <button
          type="submit"
          form="smart-playlist-form"
          rnfButton
          variant="primary"
          [disabled]="blank() || creating()">
          Create
        </button>
      </div>
    </rnf-modal>
  `,
})
export class SmartPlaylistDialog {
  protected readonly ref =
    inject<DialogRef<SmartPlaylistDraft | null>>(DialogRef);
  protected readonly name = signal('');
  protected readonly query = signal('');
  protected readonly creating = signal(false);
  private readonly checked = signal<QueryCheck | null>(null);
  /** The last check, while the query is still the one checked. */
  protected readonly shown = computed(() => {
    const check = this.checked();
    return check?.query === this.query().trim() ? check : null;
  });
  protected readonly blank = computed(
    () => this.name().trim() === '' || this.query().trim() === '',
  );

  protected async validate(): Promise<QueryCheck> {
    const check = await checkQuery(this.query().trim());
    this.checked.set(check);
    return check;
  }

  protected async create(event: Event): Promise<void> {
    event.preventDefault();
    if (this.blank() || this.creating()) return;
    this.creating.set(true);
    const name = this.name().trim();
    const { valid, query } = await this.validate();
    this.creating.set(false);
    if (valid) this.ref.close({ name, query });
  }
}
