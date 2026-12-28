import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Invalidation } from '@rn-forge/ng/core';
import { provideRnfToasts, RnfToasts } from '@rn-forge/ng-tailwind';
import { provideApiClient } from '../../core/api-client';
import { ApplyResult, MediaTarget, Plan } from '../media/media';
import { BulkCommon, BulkOperation } from './bulk';
import { InboxBulkAdapter } from './inbox-bulk-adapter';

const descriptor = (name: string, order: number) => ({
  name,
  label: name,
  kind: 'text',
  group: 'identity',
  order,
});

const common = (
  uniform: boolean,
  presentCount: number,
  distinctCount: number,
  value: unknown = null,
) => ({ uniform, presentCount, distinctCount, value });

describe('inbox bulk adapter', () => {
  const paths = ['a.mp3', 'b.mp3', 'c.mp3'];
  const targets: MediaTarget[] = paths.map((path) => ({ kind: 'inbox', path }));
  const operations: BulkOperation[] = [
    { op: 'set', field: 'language', value: 'eng', onlyMissing: true },
  ];
  const tick = () => new Promise((r) => setTimeout(r));
  const isBulk = (r: { url: string }) => r.url.endsWith('/v1/inbox/bulk-edit');

  const create = async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        InboxBulkAdapter,
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    return {
      http: TestBed.inject(HttpTestingController),
      adapter: TestBed.inject(InboxBulkAdapter),
    };
  };

  it('S8.2.4: adapter', async () => {
    const { http, adapter } = await create();
    const invalidation = TestBed.inject(Invalidation);
    const versions = () =>
      (['inbox', 'audit'] as const).map((key) => invalidation.version(key));
    const toasts = () => TestBed.inject(RnfToasts).toasts();
    expect(adapter).not.toHaveProperty('capability');

    let found: BulkCommon | undefined;
    void adapter.common(targets).then((c) => (found = c));
    await tick();
    const req = http.expectOne((r) => r.url.endsWith('/v1/inbox/common-tags'));
    expect(req.request.body).toEqual({ paths });
    http
      .expectOne((r) => r.url.includes('/v1/fields'))
      .flush({
        items: [
          descriptor('album', 1),
          descriptor('language', 2),
          descriptor('mood', 3),
        ],
      });
    req.flush({
      scopeCount: 3,
      fields: {
        album: common(false, 2, 1),
        language: common(false, 1, 1),
      },
      missing: { title: 0, album: 1, language: 2 },
    });
    await tick();
    expect(found?.fields.map((f) => f.key)).toEqual(['album', 'language']);
    expect(found?.values['album']).toEqual({
      mixed: ['Set on 2 of 3 files'],
    });
    expect(found?.missing).toEqual([
      { key: 'album', count: 1 },
      { key: 'language', count: 2 },
    ]);

    let plan: Plan | undefined;
    void adapter.apply(targets, operations, true).then((p) => (plan = p));
    await tick();
    const dry = http.expectOne(isBulk);
    expect(dry.request.body).toEqual({ paths, operations, dryRun: true });
    dry.flush({
      affected: 1,
      truncated: false,
      planToken: 'tok',
      refusals: [],
      items: [
        {
          target: 'inbox:a.mp3',
          path: 'a.mp3',
          before: { language: null },
          after: { language: 'eng' },
        },
      ],
    });
    await tick();
    expect(plan).toEqual({
      token: 'tok',
      items: [
        {
          target: targets[0],
          before: { language: null },
          after: { language: 'eng' },
        },
      ],
      refusals: [],
      affected: 1,
      truncated: false,
    });

    const apply = async (failed: { path: string; reason: string }[]) => {
      let result: ApplyResult | undefined;
      void adapter
        .apply(targets, operations, false, 'tok')
        .then((r) => (result = r));
      await tick();
      const request = http.expectOne(isBulk);
      expect(request.request.body).toEqual({
        paths,
        operations,
        dryRun: false,
        planToken: 'tok',
      });
      request.flush({ batchId: 'b1', changed: 1, failed });
      await tick();
      expect(result).toEqual({ batchId: 'b1' });
    };
    const before = versions();
    await apply([]);
    expect(versions()).toEqual(before.map((v) => v + 1));
    expect(toasts()).toHaveLength(0);

    await apply([
      { path: 'b.mp3', reason: 'disk says no' },
      { path: 'c.mp3', reason: 'disk says no' },
    ]);
    expect(toasts().map((t) => t.options)).toEqual([
      { message: '2 could not be changed', tone: 'danger' },
    ]);
    await expect(adapter.common([{ kind: 'track', id: 1 }])).rejects.toThrow(
      'Inbox bulk edit takes staged files only',
    );
    http.verify();
  });
});
