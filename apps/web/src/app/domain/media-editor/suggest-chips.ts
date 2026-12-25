import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RnfChipsInput, RnfSuggestion } from '@rn-forge/ng-tailwind';
import { catchError, from, map, of, Subject, switchMap, timer } from 'rxjs';
import { facetsGet } from '../../api/client';

const DEBOUNCE_MS = 200;
const LIMIT = 10;

/** A chips input that suggests the values of one library facet. */
@Component({
  selector: 'app-suggest-chips',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RnfChipsInput],
  template: `
    <rnf-chips-input
      [values]="values()"
      [suggestions]="suggestions()"
      removeLabel="Remove"
      (query)="typed.next($event)"
      (valuesChange)="commit($event)" />
  `,
})
export class SuggestChips {
  readonly values = input.required<string[]>();
  /** The facet to suggest from; null suggests nothing. */
  readonly facet = input.required<string | null>();
  readonly valuesChange = output<string[]>();

  protected readonly typed = new Subject<string>();

  /** A newer keystroke drops the older timer or answer. */
  protected readonly suggestions = toSignal(
    this.typed.pipe(switchMap((text) => this.suggest(text.trim()))),
    { initialValue: [] },
  );

  protected commit(values: readonly string[]): void {
    this.typed.next('');
    this.valuesChange.emit([...values]);
  }

  private suggest(prefix: string) {
    const field = this.facet();
    const none: RnfSuggestion[] = [];
    if (prefix === '' || field === null) return of(none);
    return timer(DEBOUNCE_MS).pipe(
      switchMap(() =>
        from(
          facetsGet({
            path: { field },
            query: { prefix, limit: LIMIT },
            throwOnError: true,
          }),
        ),
      ),
      map(({ data }) => data.values.map(({ value }) => ({ value }))),
      catchError(() => of(none)),
    );
  }
}
