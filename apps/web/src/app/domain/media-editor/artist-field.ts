import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
} from '@angular/core';
import { RnfField } from '@rn-forge/ng-tailwind';
import { Artists, joinArtists, splitArtists } from '../media/artists';
import { SuggestChips } from './suggest-chips';

/** The one `artist` tag, edited as main and featured names. */
@Component({
  selector: 'app-artist-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RnfField, SuggestChips],
  host: { class: 'contents' },
  template: `
    <rnf-field class="col-span-full" label="Main artists">
      <app-suggest-chips
        facet="contributors"
        [values]="artists().main"
        (valuesChange)="edit({ main: $event })" />
    </rnf-field>
    <rnf-field class="col-span-full" label="Featured artists">
      <app-suggest-chips
        facet="contributors"
        [values]="artists().featured"
        (valuesChange)="edit({ featured: $event })" />
    </rnf-field>
  `,
})
export class ArtistField {
  readonly value = input.required<string>();
  readonly valueChange = output<string>();

  protected readonly artists = computed(() => splitArtists(this.value()));

  protected edit(change: Partial<Artists>): void {
    this.valueChange.emit(joinArtists({ ...this.artists(), ...change }));
  }
}
