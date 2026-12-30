import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideApiClient } from '../../core/api-client';
import { ApplyResult, Plan } from '../media/media';
import { ApiUndoAdapter } from './api-undo-adapter';

describe('api undo adapter', () => {
  const tick = () => new Promise((r) => setTimeout(r));
  const url = (batch: string) => `/v1/audit/batches/${batch}/undo`;
  const planOut = (planToken: string) => ({
    affected: 1,
    truncated: false,
    planToken,
    refusals: [],
    items: [
      {
        id: 7,
        path: '/m/7.mp3',
        before: { album: 'Y' },
        after: { album: 'X' },
        relocation: null,
      },
    ],
  });

  const create = async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        ApiUndoAdapter,
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    return {
      http: TestBed.inject(HttpTestingController),
      adapter: TestBed.inject(ApiUndoAdapter),
    };
  };

  it('S14.2.2: adapter', async () => {
    const { http, adapter } = await create();
    let plan: Plan | undefined;
    void adapter.preview('b1').then((p) => (plan = p));
    await tick();
    const preview = http.expectOne((r) => r.url.endsWith(url('b1')));
    expect(preview.request.method).toBe('POST');
    expect(preview.request.body).toEqual({ dryRun: true });
    preview.flush(planOut('u1'));
    await tick();
    expect(plan).toEqual({
      token: 'u1',
      refusals: [],
      items: [
        {
          target: { kind: 'track', id: 7 },
          before: { album: 'Y' },
          after: { album: 'X' },
          relocation: null,
        },
      ],
    });

    let result: ApplyResult | undefined;
    void adapter.apply('u1').then((r) => (result = r));
    await tick();
    const apply = http.expectOne((r) => r.url.endsWith(url('b1')));
    expect(apply.request.method).toBe('POST');
    expect(apply.request.body).toEqual({ dryRun: false, planToken: 'u1' });
    apply.flush({ jobId: 'j1' }, { status: 202, statusText: 'Accepted' });
    await tick();
    expect(result).toEqual({ jobId: 'j1' });
    http.verify();
  });

  it('S14.2.2: adapter keeps batches apart', async () => {
    const { http, adapter } = await create();
    for (const [batch, token] of [
      ['b1', 'u1'],
      ['b2', 'u2'],
    ]) {
      const preview = adapter.preview(batch);
      await tick();
      http.expectOne((r) => r.url.endsWith(url(batch))).flush(planOut(token));
      await preview;
    }

    void adapter.apply('u1');
    await tick();
    http
      .expectOne((r) => r.url.endsWith(url('b1')))
      .flush({ jobId: 'j1' }, { status: 202, statusText: 'Accepted' });

    await expect(adapter.apply('nope')).rejects.toThrow(
      'Preview the undo first',
    );
    await tick();
    http.verify();
  });
});
