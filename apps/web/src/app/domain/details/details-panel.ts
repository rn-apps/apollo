import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { problemMessage } from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfStateBlock,
  RnfStateHeading,
} from '@rn-forge/ng-tailwind';
import { catchError, map, Observable, of, switchMap, timer } from 'rxjs';
import { Artwork } from '../media/artwork';
import { CheckBadge } from '../media/check-badge';
import { Details, DETAILS_SOURCES, Fact, ItemTarget } from './details';

/** How long a target has to stay before it is loaded. */
const LOAD_DELAY_MS = 150;

type Shown =
  { target: ItemTarget; details: Details } | { error: unknown } | null;

/** A read-only view of one item, loaded from the source of its target's kind. */
@Component({
  selector: 'app-details-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Artwork, CheckBadge, RnfButton, RnfStateBlock, RnfStateHeading],
  template: `
    <section aria-label="Details" class="flex flex-col gap-3">
      @if (target() === null) {
        <p>Select a row to see its details</p>
      } @else if (error(); as failure) {
        <rnf-state-block tone="danger">
          <h2 rnfStateHeading>Could not load the details</h2>
          <p>{{ message(failure.error) }}</p>
        </rnf-state-block>
      } @else if (item(); as shown) {
        @if (shown.details.artworkUrl !== undefined) {
          <app-artwork
            class="aspect-square w-full"
            [url]="shown.details.artworkUrl"
            [size]="512" />
        }
        <div>
          <h2 class="font-semibold">{{ shown.details.title }}</h2>
          @if (shown.details.subtitle; as subtitle) {
            <p>{{ subtitle }}</p>
          }
        </div>
        <dl>
          @for (fact of visibleFacts(); track fact.key) {
            <div>
              <dt class="text-xs text-muted">{{ fact.label }}</dt>
              <dd class="break-words">{{ fact.value }}</dd>
            </div>
          }
        </dl>
        @if (shown.details.check; as check) {
          <div>
            <app-check-badge [status]="check.status" />
            @if (check.issues.length > 0) {
              <ul>
                @for (issue of check.issues; track $index) {
                  <li>{{ issue.message }}</li>
                }
              </ul>
            }
          </div>
        }
        <div class="flex gap-2">
          @if (shown.details.actions.includes('play')) {
            <button type="button" rnfButton (click)="played.emit(shown.target)">
              Play
            </button>
          }
          @if (shown.details.actions.includes('open')) {
            <button type="button" rnfButton (click)="opened.emit(shown.target)">
              Open
            </button>
          }
          @if (shown.details.actions.includes('edit')) {
            <button type="button" rnfButton (click)="edited.emit(shown.target)">
              Edit
            </button>
          }
        </div>
      }
    </section>
  `,
})
export class DetailsPanel {
  private readonly sources = inject(DETAILS_SOURCES);

  readonly target = input.required<ItemTarget | null>();
  /** The keys of the facts to show, in order; null shows all. */
  readonly facts = input<readonly string[] | null>(null);

  readonly played = output<ItemTarget>();
  readonly opened = output<ItemTarget>();
  readonly edited = output<ItemTarget>();

  protected readonly message = problemMessage;

  private readonly shown = toSignal(
    toObservable(this.target).pipe(
      switchMap((target) => (target === null ? of(null) : this.load(target))),
    ),
    { initialValue: null },
  );

  protected readonly error = computed(() => {
    const shown = this.shown();
    return shown && 'error' in shown ? shown : null;
  });

  protected readonly item = computed(() => {
    const shown = this.shown();
    return shown && 'details' in shown ? shown : null;
  });

  protected readonly visibleFacts = computed<Fact[]>(() => {
    const all = this.item()?.details.facts ?? [];
    const keys = this.facts();
    if (keys === null) return all;
    return keys.flatMap((key) => all.filter((f) => f.key === key));
  });

  private load(target: ItemTarget): Observable<Shown> {
    return timer(LOAD_DELAY_MS).pipe(
      switchMap(() => this.sources[target.kind].load(target)),
      map((details): Shown => ({ target, details })),
      catchError((error: unknown) => of({ error })),
    );
  }
}
