import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RnfAutocomplete } from '@rn-forge/ng-tailwind';
import { Subject, switchMap } from 'rxjs';
import { suggestions } from '../facets/suggest';

/** A text input that suggests the values of one library facet. */
@Component({
  selector: 'app-suggest-input',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RnfAutocomplete],
  template: `
    <rnf-autocomplete
      [value]="value()"
      [suggestions]="found()"
      (query)="typed.next($event)"
      (valueChange)="valueChange.emit($event)"
      (selected)="picked.emit($event)" />
  `,
})
export class SuggestInput {
  readonly value = input.required<string>();
  /** The facet to suggest from. */
  readonly field = input.required<string>();
  /** The text, typed or picked. */
  readonly valueChange = output<string>();
  readonly picked = output<string>();

  protected readonly typed = new Subject<string>();

  /** A newer keystroke drops the older timer or answer. */
  protected readonly found = toSignal(
    this.typed.pipe(
      switchMap((text) => suggestions(this.field(), text.trim())),
    ),
    { initialValue: [] },
  );
}
