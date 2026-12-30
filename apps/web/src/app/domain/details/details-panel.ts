import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { hasProblemType, problemMessage } from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfStateBlock,
  RnfStateHeading,
  RnfStatusBadge,
} from '@rn-forge/ng-tailwind';
import { catchError, map, Observable, of, switchMap, timer } from 'rxjs';
import { Artwork } from '../media/artwork';
import { CheckBadge, missingTags } from '../media/check-badge';
import { MISSING_TAG } from '../media/media';
import {
  Details,
  DETAILS_SOURCES,
  DetailsAction,
  Fact,
  ItemAction,
  ItemTarget,
} from './details';

/** How long a target has to stay before it is loaded. */
const LOAD_DELAY_MS = 150;

type Shown =
  { target: ItemTarget; details: Details } | { error: unknown } | null;

/** A read-only view of one item, loaded from the source of its target's kind. */
@Component({
  selector: 'app-details-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Artwork,
    CheckBadge,
    NgTemplateOutlet,
    RnfButton,
    RnfStateBlock,
    RnfStateHeading,
    RnfStatusBadge,
  ],
  template: `
    <section aria-label="Details" class="flex flex-col gap-3">
      @if (target() === null || gone()) {
        <p class="py-16 text-center text-muted">
          Select a row to see its details
        </p>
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
          <h2 class="break-words text-base font-semibold">
            {{ shown.details.title }}
          </h2>
          @if (shown.details.subtitle; as subtitle) {
            <p class="text-muted">{{ subtitle }}</p>
          }
        </div>
        @if (hasActions(shown.details) || actions().length > 0) {
          <div class="flex flex-wrap gap-2">
            @if (offers(shown.details, 'play')) {
              <button
                type="button"
                rnfButton
                (click)="played.emit(shown.target)">
                Play
              </button>
            }
            @if (offers(shown.details, 'open')) {
              <button
                type="button"
                rnfButton
                (click)="opened.emit(shown.target)">
                Open
              </button>
            }
            @if (offers(shown.details, 'edit')) {
              <button
                type="button"
                rnfButton
                (click)="edited.emit(shown.target)">
                Edit
              </button>
            }
            @for (action of actions(); track action.id) {
              @let capability = action.capability(shown.target);
              <button
                type="button"
                rnfButton
                [disabled]="!capability.available"
                [disabledReason]="capability.reason"
                (click)="capability.available && action.run(shown.target)">
                {{ action.label }}
              </button>
            }
          </div>
        }
        @if (shown.details.problems) {
          <ng-container [ngTemplateOutlet]="verdict" />
        }
        @if (visibleFacts().length > 0) {
          <dl class="text-xs">
            <ng-container
              [ngTemplateOutlet]="rows"
              [ngTemplateOutletContext]="{ $implicit: visibleFacts() }" />
          </dl>
        }
        @if (shown.details.section; as section) {
          <h3 class="font-semibold">{{ section.title }}</h3>
          <dl class="text-xs">
            <ng-container
              [ngTemplateOutlet]="rows"
              [ngTemplateOutletContext]="{ $implicit: section.facts }" />
          </dl>
        }
        @if (!shown.details.problems) {
          <ng-container [ngTemplateOutlet]="verdict" />
        }
        <ng-template #rows let-facts>
          @for (fact of facts; track fact.key) {
            <div
              class="grid grid-cols-[5rem_1fr] gap-2 border-b border-border py-1.5">
              <dt class="text-subtle">{{ fact.label }}</dt>
              <dd
                class="min-w-0 break-words"
                [class.text-danger]="fact.missing">
                {{ fact.value }}
              </dd>
            </div>
          }
        </ng-template>
        <ng-template #verdict>
          @for (problem of shown.details.problems; track $index) {
            <section
              data-testid="problem"
              class="flex flex-col gap-2 rounded border border-border p-2 text-xs">
              <h3>
                <rnf-status-badge
                  [tone]="problem.tone"
                  [label]="problem.title" />
              </h3>
              @for (group of problem.groups; track $index) {
                <div>
                  @if (group.title) {
                    <h4 class="font-semibold">{{ group.title }}</h4>
                  }
                  <dl>
                    @for (fact of group.facts; track fact.key) {
                      <div class="grid grid-cols-[5rem_1fr] gap-2 py-0.5">
                        <dt class="text-subtle">{{ fact.label }}</dt>
                        <dd class="min-w-0 break-words">{{ fact.value }}</dd>
                      </div>
                    }
                  </dl>
                </div>
              }
              @if (problem.hint; as hint) {
                <p class="text-muted">{{ hint }}</p>
              }
            </section>
          }
          @if (shown.details.check; as check) {
            <div>
              <app-check-badge
                [status]="check.status"
                [state]="check.state ?? null"
                [missing]="missing()" />
              @if (issues().length > 0) {
                <ul>
                  @for (issue of issues(); track $index) {
                    <li>{{ issue.message }}</li>
                  }
                </ul>
              }
            </div>
          }
        </ng-template>
      }
    </section>
  `,
})
export class DetailsPanel {
  private readonly sources = inject(DETAILS_SOURCES);

  readonly target = input.required<ItemTarget | null>();
  /** The keys of the facts to show, in order; null shows all. */
  readonly facts = input<readonly string[] | null>(null);
  /** Buttons to leave out. */
  readonly hidden = input<readonly DetailsAction[]>([]);
  /** A change loads the target again; what is shown stays until the answer. */
  readonly version = input(0);
  /** The page's own buttons, after the standard ones. */
  readonly actions = input<readonly ItemAction[]>([]);

  readonly played = output<ItemTarget>();
  readonly opened = output<ItemTarget>();
  readonly edited = output<ItemTarget>();

  protected readonly message = problemMessage;

  private readonly request = computed(() => ({
    target: this.target(),
    version: this.version(),
  }));

  private readonly shown = toSignal(
    toObservable(this.request).pipe(
      switchMap(({ target }) =>
        target === null ? of(null) : this.load(target),
      ),
    ),
    { initialValue: null },
  );

  protected readonly error = computed(() => {
    const shown = this.shown();
    return shown && 'error' in shown ? shown : null;
  });

  /** Whether the item no longer exists. */
  protected readonly gone = computed(() =>
    hasProblemType(this.error()?.error, '/problems/not-found'),
  );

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

  protected readonly missing = computed(() => {
    const check = this.item()?.details.check;
    return check ? missingTags(check) : [];
  });

  /** The issues the badge does not already name. */
  protected readonly issues = computed(() => {
    const check = this.item()?.details.check;
    if (!check) return [];
    return check.state === 'needs-tags'
      ? check.issues.filter((i) => i.code !== MISSING_TAG)
      : check.issues;
  });

  protected offers(details: Details, action: DetailsAction): boolean {
    return details.actions.includes(action) && !this.hidden().includes(action);
  }

  protected hasActions(details: Details): boolean {
    return details.actions.some((action) => this.offers(details, action));
  }

  private load(target: ItemTarget): Observable<Shown> {
    return timer(LOAD_DELAY_MS).pipe(
      switchMap(() => this.sources[target.kind].load(target)),
      map((details): Shown => ({ target, details })),
      catchError((error: unknown) => of({ error })),
    );
  }
}
