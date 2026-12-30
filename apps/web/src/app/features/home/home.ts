import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { injectInvalidation, problemMessage } from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfStateBlock,
  RnfStateHeading,
  RnfToasts,
} from '@rn-forge/ng-tailwind';
import { catchError, from, map, of, switchMap } from 'rxjs';
import {
  dashboardGet,
  errorsRecheck,
  type DashboardResponse,
} from '../../api/client';
import {
  bytes,
  counted,
  duration,
  grouped,
  MISSING,
  relative,
  span,
} from '../../core/format';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { JobProgress } from '../../domain/job-progress/job-progress';
import { Artwork, trackArtworkUrl } from '../../domain/media/artwork';
import { encodeTarget } from '../../domain/media/target-codec';
import { ScanAction } from '../../domain/scan/scan-action';
import { PageCard } from '../../shell/page-card';
import { PageHero } from '../../shell/page-hero';

const LOSSLESS = new Set(['FLAC', 'ALAC', 'WAV', 'WAVE', 'AIFF']);

interface Loaded {
  data?: DashboardResponse;
  error?: unknown;
}

function vitals({ totals }: DashboardResponse) {
  const formats = Object.entries(totals.formats);
  const files = formats.reduce((sum, [, count]) => sum + count, 0);
  const lossless = formats.reduce(
    (sum, [name, count]) => sum + (LOSSLESS.has(name) ? count : 0),
    0,
  );
  return [
    {
      id: 'tracks',
      label: 'Tracks',
      value: grouped(totals.tracks),
      detail: `+${grouped(totals.addedLast7d)} this week`,
      link: '/library',
    },
    {
      id: 'albums',
      label: 'Albums',
      value: grouped(totals.albums),
      detail: counted(totals.artists, 'artist'),
      link: '/albums',
    },
    {
      id: 'duration',
      label: 'Duration',
      value: span(totals.durationSeconds),
      detail: `avg ${duration(totals.avgDurationSeconds)}`,
    },
    {
      id: 'disk',
      label: 'On disk',
      value: bytes(totals.bytes),
      detail: `avg ${totals.tracks ? bytes(totals.bytes / totals.tracks) : MISSING}`,
    },
    {
      id: 'lossless',
      label: 'Lossless',
      value: `${files ? Math.round((lossless / files) * 100) : 0}%`,
      detail: formats
        .map(([name, count]) => `${grouped(count)} ${name}`)
        .join(' · '),
    },
    {
      id: 'bitrate',
      label: 'Avg bitrate',
      value: `${grouped(Math.round(totals.avgBitrate / 1000))}k`,
      detail: `across ${counted(totals.tracks, 'file')}`,
    },
  ];
}

function attentionCards({ attention }: DashboardResponse) {
  return [
    {
      title: 'Tracks failing checks',
      count: attention.failingChecks,
      detail: Object.entries(attention.byRule)
        .filter(([, count]) => count > 0)
        .map(
          ([rule, count]) => `${grouped(count)} ${rule.replace(/[-_]/g, ' ')}`,
        )
        .join(' · '),
      verb: 'Fix',
      link: '/errors',
      hot: true,
    },
    {
      title: 'Files staged in inbox',
      count: attention.inboxStaged,
      detail: 'awaiting promotion',
      verb: 'Review',
      link: '/inbox',
      hot: false,
    },
    {
      title: 'Stale validations',
      count: attention.staleChecks,
      detail: 'not checked yet',
      verb: 'Re-check',
      link: '/errors',
      hot: false,
    },
  ].filter((card) => card.count > 0);
}

/** Home: how the library is and what needs the user, from one dashboard call. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Artwork,
    JobProgress,
    PageCard,
    PageHero,
    RnfButton,
    RnfStateBlock,
    RnfStateHeading,
    RouterLink,
    ScanAction,
  ],
  selector: 'app-home',
  host: { class: 'block min-h-full' },
  templateUrl: './home.html',
})
export class Home {
  private readonly invalidation = injectInvalidation<ApolloKey>();
  private readonly router = inject(Router);
  private readonly toasts = inject(RnfToasts);
  private readonly retries = signal(0);
  protected readonly rechecking = signal(false);

  private readonly loaded = toSignal(
    toObservable(
      computed(() =>
        [
          this.retries(),
          ...(['tracks', 'audit', 'inbox', 'errors'] as const).map((key) =>
            this.invalidation.version(key),
          ),
        ].join(),
      ),
    ).pipe(
      switchMap(() =>
        from(dashboardGet({ throwOnError: true })).pipe(
          map(({ data }): Loaded => ({ data })),
          catchError((error: unknown) => of<Loaded>({ error })),
        ),
      ),
    ),
    { initialValue: {} as Loaded },
  );

  protected readonly data = computed(() => this.loaded().data);
  protected readonly error = computed(() => this.loaded().error);
  protected readonly meta = computed(() => {
    const data = this.data();
    if (!data) return this.error() ? '' : 'Loading…';
    const { totals, attention } = data;
    const checked = attention.checkedAt
      ? relative(attention.checkedAt)
      : 'never';
    return `${counted(totals.tracks, 'track')} · ${counted(totals.albums, 'album')} · last validated ${checked}`;
  });
  protected readonly vitals = computed(() => {
    const data = this.data();
    return data ? vitals(data) : [];
  });
  protected readonly cards = computed(() => {
    const data = this.data();
    return data ? attentionCards(data) : [];
  });
  protected readonly genreMax = computed(() =>
    Math.max(1, ...(this.data()?.genres ?? []).map((g) => g.count)),
  );
  protected readonly ranks = computed(() => {
    const apple = this.data()?.apple;
    return [
      {
        id: 'most-played',
        heading: 'Most played',
        rows: (apple?.mostPlayed ?? []).map((t) => ({
          path: t.path,
          title: t.title,
          value: grouped(t.playCount),
        })),
      },
      {
        id: 'most-loved',
        heading: 'Most loved',
        rows: (apple?.mostLoved ?? []).map((t) => ({
          path: t.path,
          title: t.title,
          value: `♥ ${t.rating ?? ''}`.trim(),
        })),
      },
    ];
  });

  protected readonly grouped = grouped;
  protected readonly relative = relative;
  protected readonly message = problemMessage;
  protected readonly artwork = trackArtworkUrl;

  protected item(id: number): string {
    return encodeTarget({ kind: 'track', id });
  }

  protected retry(): void {
    this.retries.update((n) => n + 1);
  }

  protected scanStarted(jobId: string): void {
    this.queued('Scan started', jobId);
  }

  protected async recheck(): Promise<void> {
    this.rechecking.set(true);
    try {
      const { data } = await errorsRecheck({
        body: { staleOnly: true },
        throwOnError: true,
      });
      this.queued('Re-check queued', data.jobId);
    } catch (error) {
      this.toasts.show({ message: problemMessage(error), tone: 'danger' });
    } finally {
      this.rechecking.set(false);
    }
  }

  private queued(message: string, jobId: string): void {
    this.toasts.show({
      message,
      tone: 'success',
      action: {
        label: 'View job',
        run: () => void this.router.navigate(['/jobs', jobId]),
      },
    });
  }
}
