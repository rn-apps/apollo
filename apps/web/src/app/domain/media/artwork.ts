import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
} from '@angular/core';
import { injectInvalidation } from '@rn-forge/ng/core';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import type { TagValue } from './media';

/** A track's artwork URL, without a size; null only when the track is known to have none. */
export function trackArtworkUrl(
  id: number,
  hasArtwork: TagValue | undefined,
): string | null {
  return hasArtwork === false ? null : `/v1/tracks/${id}/artwork`;
}

/** A staged file's artwork URL, without a size; null only when the file is known to have none. */
export function inboxArtworkUrl(
  path: string,
  hasArtwork: TagValue | undefined,
): string | null {
  return hasArtwork === false
    ? null
    : `/v1/inbox/artwork?path=${encodeURIComponent(path)}`;
}

/** An artwork thumbnail, or ♫ where there is none; the parent's class sizes it. */
@Component({
  selector: 'app-artwork',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block overflow-hidden rounded' },
  template: `
    @for (src of sources(); track src) {
      <img
        [src]="src"
        alt=""
        class="h-full w-full"
        [class.object-cover]="fit() === 'cover'"
        [class.object-contain]="fit() === 'contain'"
        (error)="failed.set(true)" />
    } @empty {
      <span
        aria-hidden="true"
        class="grid h-full w-full place-items-center bg-linear-135 from-surface-2 to-surface-3 text-muted">
        ♫
      </span>
    }
  `,
})
export class Artwork {
  readonly url = input.required<string | null>();
  /** The thumbnail to ask for. */
  readonly size = input.required<64 | 256 | 512>();
  readonly fit = input<'cover' | 'contain'>('cover');
  private readonly invalidation = injectInvalidation<ApolloKey>();
  /** The URL does not change when the picture does, so a write adds a version. */
  private readonly version = computed(
    () =>
      this.invalidation.version('tracks') + this.invalidation.version('inbox'),
  );
  protected readonly failed = linkedSignal({
    source: () => `${this.url()} ${this.version()}`,
    computation: () => false,
  });
  protected readonly sources = computed(() => {
    const url = this.url();
    if (url === null || this.failed()) return [];
    const version = this.version();
    const query = `${url.includes('?') ? '&' : '?'}size=${this.size()}`;
    return [`${url}${query}${version > 0 ? `&v=${version}` : ''}`];
  });
  /** Whether ♫ shows instead of a picture. */
  readonly empty = computed(() => this.sources().length === 0);
}
