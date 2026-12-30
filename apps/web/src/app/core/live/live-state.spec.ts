import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  injectInvalidation,
  RNF_EVENT_SOURCE_FACTORY,
} from '@rn-forge/ng/core';
import type { JobFrame } from './frames';
import type { ApolloKey } from './invalidation-keys';
import { LiveState } from './live-state';

const sources: FakeEventSource[] = [];

class FakeEventSource {
  readyState = 0;
  private readonly listeners = new Map<string, ((e: Event) => void)[]>();

  constructor(
    readonly url: string,
    readonly init?: unknown,
  ) {
    sources.push(this);
  }

  addEventListener(name: string, fn: (e: Event) => void): void {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), fn]);
  }

  close(): void {
    this.readyState = 2;
  }

  emit(name: string, data: unknown): void {
    this.dispatch(name, new MessageEvent(name, { data: JSON.stringify(data) }));
  }

  open(): void {
    this.readyState = 1;
    this.dispatch('open', new Event('open'));
  }

  fail(): void {
    this.readyState = 0;
    this.dispatch('error', new Event('error'));
  }

  private dispatch(name: string, event: Event): void {
    for (const fn of this.listeners.get(name) ?? []) fn(event);
  }
}

@Component({ selector: 'app-test-one', template: '' })
class TestOne {
  readonly live = inject(LiveState);
}

@Component({ selector: 'app-test-two', template: '' })
class TestTwo {
  readonly live = inject(LiveState);
}

function job(
  id: string,
  state: JobFrame['state'],
  type: JobFrame['type'] = 'scan',
): JobFrame {
  return {
    id,
    type,
    state,
    progress: 0,
    progressNote: null,
    error: null,
    createdAt: '2026-01-01T00:00:00Z',
    startedAt: null,
    finishedAt: null,
  };
}

describe('live state', () => {
  beforeEach(() => {
    sources.length = 0;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: RNF_EVENT_SOURCE_FACTORY,
          useValue: (url: string, init?: unknown) =>
            new FakeEventSource(url, init),
        },
      ],
    });
  });

  it('S2.3.1: frames update signals', () => {
    const live = TestBed.inject(LiveState);
    const status = { worker: { state: 'running', held: 0 } };
    sources[0].emit('status', status);
    sources[0].emit('job', job('a', 'running'));
    sources[0].emit('job', job('b', 'pending'));
    expect(live.status()).toEqual(status);
    expect([...live.jobs().keys()]).toEqual(['a', 'b']);
    sources[0].emit('job', job('a', 'succeeded'));
    expect([...live.jobs().keys()]).toEqual(['b']);
  });

  it('S4.4.1: last frames keep terminal jobs', () => {
    const live = TestBed.inject(LiveState);
    sources[0].emit('job', job('a', 'running'));
    sources[0].emit('job', job('a', 'succeeded'));
    expect(live.jobs().has('a')).toBe(false);
    expect(live.lastFrames().get('a')?.state).toBe('succeeded');
  });

  it('S2.3.1: one connection', () => {
    TestBed.createComponent(TestOne);
    TestBed.createComponent(TestTwo);
    expect(sources.length).toBe(1);
    expect(sources[0].url.endsWith('/v1/events')).toBe(true);
  });

  it('S2.3.1: connection state', () => {
    const live = TestBed.inject(LiveState);
    TestBed.tick();
    expect(live.connection()).toBe('closed');
    sources[0].open();
    TestBed.tick();
    expect(live.connection()).toBe('open');
    sources[0].fail();
    TestBed.tick();
    expect(live.connection()).toBe('reconnecting');
  });

  it('S2.3.2: bulk edit invalidates', () => {
    TestBed.inject(LiveState);
    const inv = TestBed.runInInjectionContext(() =>
      injectInvalidation<ApolloKey>(),
    );
    const keys: ApolloKey[] = ['tracks', 'albums', 'facets', 'inbox'];
    const before = Object.fromEntries(keys.map((k) => [k, inv.version(k)]));
    sources[0].emit('job', job('x', 'succeeded', 'bulk_edit'));
    expect(inv.version('tracks')).toBeGreaterThan(before['tracks']);
    expect(inv.version('albums')).toBeGreaterThan(before['albums']);
    expect(inv.version('facets')).toBeGreaterThan(before['facets']);
    expect(inv.version('inbox')).toBe(before['inbox']);
    const inbox = inv.version('inbox');
    sources[0].emit('job', job('y', 'succeeded', 'download'));
    expect(inv.version('inbox')).toBeGreaterThan(inbox);
  });
});
