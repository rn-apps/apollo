import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { problemMessage } from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfControl,
  RnfField,
  RnfStateBlock,
  RnfStateHeading,
} from '@rn-forge/ng-tailwind';
import { catchError, map, of, switchMap } from 'rxjs';
import { MISSING } from '../../core/format';
import {
  MediaAdapter,
  MediaItem,
  MediaQuality,
  ReplaceSource,
} from '../media/media';

type Answer = { source: ReplaceSource } & (
  { quality: MediaQuality } | { error: unknown }
);

function cells(q: MediaQuality): string[] {
  return [
    q.format || MISSING,
    q.bitrateKbps === null ? MISSING : `${q.bitrateKbps} kbps`,
    q.sampleRateHz === null ? MISSING : `${q.sampleRateHz / 1000} kHz`,
  ];
}

/** The replace form: checks a candidate's quality, then emits it as the new source. */
@Component({
  selector: 'app-media-replace-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RnfButton, RnfControl, RnfField, RnfStateBlock, RnfStateHeading],
  template: `
    <div class="flex flex-col gap-2">
      <rnf-field
        label="Source path or URL"
        hint="A path on this computer, a file name in the inbox, or a URL. The current file goes to trash.">
        <input
          rnfControl
          [value]="text()"
          [disabled]="disabled()"
          (input)="edit($any($event.target).value)"
          (keydown.enter)="check()" />
      </rnf-field>
      <button
        type="button"
        rnfButton
        class="self-start"
        [disabled]="disabled()"
        (click)="check()">
        Check quality
      </button>
      @if (result(); as result) {
        @if (result === 'checking') {
          <p role="status">Checking…</p>
        } @else if ('error' in result) {
          <rnf-state-block tone="danger" live="assertive">
            <h3 rnfStateHeading>Could not check the source</h3>
            <p>{{ message(result.error) }}</p>
          </rnf-state-block>
        } @else {
          @if ('url' in result.source) {
            <p>A URL is downloaded and checked when you replace.</p>
          }
          <table class="self-start text-left">
            <thead>
              <tr>
                <td></td>
                <th scope="col">Current</th>
                <th scope="col">Candidate</th>
              </tr>
            </thead>
            <tbody>
              @for (row of rows(result.quality); track row.label) {
                <tr>
                  <th scope="row">{{ row.label }}</th>
                  <td>{{ row.current }}</td>
                  <td>{{ row.candidate }}</td>
                </tr>
              }
            </tbody>
          </table>
          <rnf-field
            label="Allow mismatch / downgrade"
            title="Allows a duration mismatch or lower-quality replacement">
            <input
              type="checkbox"
              [checked]="force()"
              [disabled]="disabled()"
              (change)="force.set($any($event.target).checked)" />
          </rnf-field>
          <button
            type="button"
            rnfButton
            variant="primary"
            class="self-start"
            [disabled]="disabled()"
            (click)="replace(result.source)">
            Replace
          </button>
        }
      }
    </div>
  `,
})
export class MediaReplaceForm {
  readonly item = input.required<MediaItem>();
  readonly adapter = input.required<MediaAdapter>();
  readonly disabled = input(false);
  readonly replaced = output<ReplaceSource>();

  protected readonly message = problemMessage;
  protected readonly text = signal('');

  /** The source being checked; a new item drops it. */
  private readonly source = linkedSignal<MediaItem, ReplaceSource | null>({
    source: this.item,
    computation: () => null,
  });

  /** Whether to replace despite a mismatch; a new source drops it. */
  protected readonly force = linkedSignal({
    source: this.source,
    computation: () => false,
  });

  private readonly answer = toSignal(
    toObservable(this.source).pipe(
      switchMap((source) =>
        source === null
          ? of(null)
          : this.adapter()
              .probe(this.item().target, source)
              .pipe(
                map((quality): Answer => ({ source, quality })),
                catchError((error: unknown) => of<Answer>({ source, error })),
              ),
      ),
    ),
    { initialValue: null },
  );

  /** The answer for the current source only, so a late one never shows. */
  protected readonly result = computed<Answer | 'checking' | null>(() => {
    const source = this.source();
    if (source === null) return null;
    const answer = this.answer();
    return answer?.source === source ? answer : 'checking';
  });

  protected edit(value: string): void {
    this.text.set(value);
    this.source.set(null);
  }

  protected check(): void {
    const value = this.text().trim();
    if (value === '' || this.disabled()) return;
    this.source.set(
      /^https?:\/\//i.test(value) ? { url: value } : { path: value },
    );
  }

  protected replace(source: ReplaceSource): void {
    this.replaced.emit(this.force() ? { ...source, force: true } : source);
  }

  protected rows(
    candidate: MediaQuality,
  ): { label: string; current: string; candidate: string }[] {
    const current = cells(this.item().quality);
    const next = cells(candidate);
    return ['Format', 'Bit rate', 'Sample rate'].map((label, i) => ({
      label,
      current: current[i],
      candidate: next[i],
    }));
  }
}
