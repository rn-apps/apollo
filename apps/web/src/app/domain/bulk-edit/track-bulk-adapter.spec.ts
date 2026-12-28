import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideApiClient } from '../../core/api-client';
import type { StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { ApplyResult, MediaTarget, Plan } from '../media/media';
import { BulkCommon, BulkOperation } from './bulk';
import { TrackBulkAdapter } from './track-bulk-adapter';

const status = signal<StatusFrame | null>(null);

const statusWith = (
  available: boolean,
  reason: string | null,
): StatusFrame => ({
  worker: { state: 'running', held: 0 },
  capabilities: { library_mutation: { available, reason } },
});

const descriptor = (name: string, kind: string, order: number) => ({
  name,
  label: name,
  kind,
  group: 'identity',
  order,
});

const common = (
  uniform: boolean,
  presentCount: number,
  distinctCount: number,
  value: unknown = null,
) => ({ uniform, presentCount, distinctCount, value });

describe('track bulk adapter', () => {
  const targets: MediaTarget[] = [1, 2, 3].map((id) => ({ kind: 'track', id }));
  const operations: BulkOperation[] = [
    { op: 'set', field: 'album', value: 'Y' },
  ];
  const tick = () => new Promise((r) => setTimeout(r));

  const create = async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        { provide: LiveState, useValue: { status } },
        TrackBulkAdapter,
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    return {
      http: TestBed.inject(HttpTestingController),
      adapter: TestBed.inject(TrackBulkAdapter),
    };
  };

  beforeEach(() => status.set(null));

  it('S6.2.3: common', async () => {
    const { http, adapter } = await create();
    let result: BulkCommon | undefined;
    void adapter.common(targets).then((c) => (result = c));
    await tick();
    const req = http.expectOne((r) => r.url.endsWith('/v1/tracks/common-tags'));
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ ids: [1, 2, 3] });
    http
      .expectOne((r) => r.url.includes('/v1/fields'))
      .flush({
        items: [
          descriptor('album', 'text', 1),
          descriptor('title', 'text', 2),
          descriptor('year', 'integer', 3),
          descriptor('comments', 'text', 4),
          descriptor('genres', 'list', 5),
          descriptor('composers', 'list', 6),
        ],
      });
    req.flush({
      scopeCount: 3,
      missing: {},
      fields: {
        album: common(true, 3, 1, 'First'),
        title: common(false, 3, 3),
        year: common(false, 2, 1),
        comments: common(false, 0, 0),
        genres: common(false, 3, 2),
      },
    });
    await tick();
    expect(result?.fields.map((f) => f.key)).toEqual([
      'album',
      'title',
      'year',
      'comments',
      'genres',
      'composers',
    ]);
    expect(result?.values).toEqual({
      album: { value: 'First' },
      title: { mixed: ['3 different values'] },
      year: { mixed: ['Set on 2 of 3 tracks'] },
      comments: { value: null },
      genres: { mixed: [['2 different values']] },
      composers: { value: [] },
    });
    http.verify();
  });

  it('S6.2.3: preview and apply', async () => {
    const { http, adapter } = await create();
    let plan: Plan | undefined;
    void adapter.apply(targets, operations, true).then((p) => (plan = p));
    await tick();
    const dry = http.expectOne((r) => r.url.endsWith('/v1/tracks/bulk-edit'));
    expect(dry.request.body).toEqual({
      ids: [1, 2, 3],
      operations,
      dryRun: true,
    });
    dry.flush({
      affected: 250,
      truncated: true,
      planToken: 'tok',
      refusals: [],
      items: [],
    });
    await tick();
    expect(plan).toEqual({
      token: 'tok',
      items: [],
      refusals: [],
      affected: 250,
      truncated: true,
    });

    let result: ApplyResult | undefined;
    void adapter
      .apply(targets, operations, false, 'tok')
      .then((r) => (result = r));
    await tick();
    const apply = http.expectOne((r) => r.url.endsWith('/v1/tracks/bulk-edit'));
    expect(apply.request.body).toEqual({
      ids: [1, 2, 3],
      operations,
      dryRun: false,
      planToken: 'tok',
    });
    apply.flush({ jobId: 'j1' }, { status: 202, statusText: 'Accepted' });
    await tick();
    expect(result).toEqual({ jobId: 'j1' });
    await expect(
      adapter.common([{ kind: 'inbox', path: '/in/x.flac' }]),
    ).rejects.toThrow('Bulk edit takes tracks only');
    http.verify();
  });

  it('S6.2.3: capability', async () => {
    const { adapter } = await create();
    const reason = 'iCloud Sync Library is active';
    status.set(statusWith(false, reason));
    expect(adapter.capability()).toEqual({ available: false, reason });
    status.set(statusWith(true, null));
    expect(adapter.capability()).toEqual({ available: true });
  });
});
