import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { provideApiClient } from '../../core/api-client';
import { LiveState } from '../../core/live/live-state';
import { TagsFromPath } from './tags-from-path';
import { TrackMediaAdapter } from './track-adapter';

const tick = () => new Promise((r) => setTimeout(r));

const field = (name: string, current: unknown, proposed: unknown) => ({
  field: name,
  current,
  proposed,
  confidence: 'high',
});

const proposal = (id: number, fields: unknown[], error: string | null) => ({
  target: `track:${id}`,
  source: 'path',
  path: `/m/${id}.mp3`,
  fields,
  error,
});

const planOut = (changes: Record<string, unknown>, token = 'p1') => ({
  planToken: token,
  affected: 1,
  truncated: false,
  refusals: [],
  items: [
    {
      id: 1,
      path: '/m/1.mp3',
      before: {},
      after: changes,
      relocation: null,
    },
  ],
});

describe('tags from path', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        { provide: LiveState, useValue: { status: signal(null) } },
        TrackMediaAdapter,
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  const request = async (end: string) => {
    await tick();
    return http.expectOne((r) => r.url.endsWith(end));
  };

  const check = async (id: number, extra: Record<string, unknown> = {}) =>
    (await request(`/v1/tracks/${id}/check`)).flush({
      missing: [],
      inconsistent: {},
      ...extra,
    });

  it('S11.4.1: offered', async () => {
    const result = firstValueFrom(TestBed.inject(TagsFromPath).preview([1, 2]));
    const proposals = await request('/v1/proposals');
    expect(proposals.request.body).toEqual({
      targets: ['track:1', 'track:2'],
      sources: ['path'],
    });
    proposals.flush({
      items: [
        proposal(
          1,
          [
            field('album', 'Frist', 'First'),
            field('artist', 'AC/DC', 'AC_DC'),
            field('genres', null, ['Rock']),
          ],
          null,
        ),
        proposal(2, [], 'Path is too shallow'),
      ],
      pattern: null,
      patterns: [],
    });
    await check(1, {
      missing: ['genres'],
      inconsistent: { album: ['First', 'Frist'] },
    });
    await check(2);
    const accept = await request('/v1/proposals/accept');
    const changes = { album: 'First', genres: ['Rock'] };
    expect(accept.request.body).toEqual({
      items: [{ target: 'track:1', changes }],
      dryRun: true,
    });
    accept.flush(planOut(changes));
    const plan = await result;
    expect(plan.token).toBe('p1');
    expect(plan.note).toContain('Relocate is usually right');
    expect(plan.refusals).toEqual([
      {
        target: { kind: 'track', id: 2 },
        code: 'no-path-value',
        message: 'Path is too shallow',
      },
    ]);

    const narrowed = firstValueFrom(
      plan.narrow!([{ target: { kind: 'track', id: 1 }, fields: ['album'] }]),
    );
    const again = await request('/v1/proposals/accept');
    expect(again.request.body).toEqual({
      items: [{ target: 'track:1', changes: { album: 'First' } }],
      dryRun: true,
    });
    again.flush(planOut({ album: 'First' }, 'p2'));
    expect((await narrowed).token).toBe('p2');
    expect((await narrowed).narrow).toBeUndefined();
    http.verify();
  });

  it('S11.4.1: drawer', async () => {
    const adapter = TestBed.inject(TrackMediaAdapter);
    const target = { kind: 'track', id: 1 } as const;
    const preview = firstValueFrom(adapter.tagsFromPath(target, true));
    (await request('/v1/proposals')).flush({
      items: [proposal(1, [field('album', 'Frist', 'First')], null)],
      pattern: null,
      patterns: [],
    });
    await check(1, { inconsistent: { album: ['First', 'Frist'] } });
    (await request('/v1/proposals/accept')).flush(planOut({ album: 'First' }));
    const plan = await preview;

    const applied = firstValueFrom(
      adapter.tagsFromPath(target, false, plan.token),
    );
    const req = await request('/v1/proposals/accept');
    expect(req.request.body).toEqual({
      items: [{ target: 'track:1', changes: { album: 'First' } }],
      dryRun: false,
      planToken: 'p1',
    });
    req.flush({ jobId: 'j1' }, { status: 202, statusText: 'Accepted' });
    expect(await applied).toEqual({ jobId: 'j1' });
    http.verify();
  });
});
