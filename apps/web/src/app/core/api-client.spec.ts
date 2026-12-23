import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { hasProblemType, problemMessage } from '@rn-forge/ng/core';
import { livezList, tracksGet } from '../api/client';
import { client } from '../api/client/client.gen';
import { provideApiClient } from './api-client';

const problem = {
  type: '/problems/conflict',
  title: 'Conflict',
  status: 409,
  detail: 'Busy',
};

async function configure(): Promise<HttpTestingController> {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      ...provideApiClient(),
    ],
  });
  await TestBed.inject(ApplicationInitStatus).donePromise;
  return TestBed.inject(HttpTestingController);
}

async function conflict(http: HttpTestingController): Promise<unknown> {
  const p = tracksGet({ path: { track_id: 1 }, throwOnError: true }).catch(
    (e: unknown) => e,
  );
  await Promise.resolve();
  http
    .expectOne((r) => r.method === 'GET')
    .flush(problem, {
      status: 409,
      statusText: 'Conflict',
      headers: { 'Content-Type': 'application/problem+json' },
    });
  return p;
}

describe('api client', () => {
  it('S2.2.2: typed get', async () => {
    const http = await configure();
    const p = livezList({ throwOnError: true });
    await Promise.resolve();
    http.expectOne('/livez').flush({ status: 'pass' });
    expect((await p).data).toEqual({ status: 'pass' });
  });

  it('S2.2.2: problem type', async () => {
    const error = await conflict(await configure());
    expect(error).toBeInstanceOf(HttpErrorResponse);
    expect(hasProblemType(error, '/problems/conflict')).toBe(true);
    expect(problemMessage(error)).toBe('Busy');
  });

  it('S2.2.2: one interceptor', async () => {
    await configure();
    TestBed.resetTestingModule();
    const error = await conflict(await configure());
    expect(error).toBeInstanceOf(HttpErrorResponse);
    expect(client.interceptors.error.fns.filter(Boolean)).toHaveLength(1);
  });
});
