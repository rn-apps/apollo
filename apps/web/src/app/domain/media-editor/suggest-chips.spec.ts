import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ApplicationInitStatus } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideApiClient } from '../../core/api-client';
import { SuggestChips } from './suggest-chips';

describe('SuggestChips', () => {
  let fixture: ComponentFixture<SuggestChips>;
  let http: HttpTestingController;

  async function create(facet: string | null): Promise<void> {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SuggestChips);
    fixture.componentRef.setInput('values', []);
    fixture.componentRef.setInput('facet', facet);
    fixture.detectChanges();
    vi.useFakeTimers();
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  async function advance(ms: number): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms);
    fixture.detectChanges();
  }

  async function type(value: string): Promise<void> {
    const input = (fixture.nativeElement as HTMLElement).querySelector(
      'input',
    ) as HTMLInputElement;
    input.dispatchEvent(new Event('focusin', { bubbles: true }));
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await advance(0);
  }

  const requests = (): TestRequest[] =>
    http.match((r) => r.url.startsWith('/v1/facets/contributors'));

  const options = () =>
    Array.from(document.body.querySelectorAll('[role="option"]')).map((o) =>
      o.textContent?.replace('+', '').trim(),
    );

  it('S6.5.1: suggestions', async () => {
    await create('contributors');
    await type('b');
    await advance(100);
    await type('be');
    await advance(199);
    expect(requests()).toHaveLength(0);
    await advance(1);
    const made = requests();
    expect(made).toHaveLength(1);
    const url = new URL(made[0].request.urlWithParams, 'http://x');
    expect(url.searchParams.get('prefix')).toBe('be');
    expect(url.searchParams.get('limit')).toBe('10');
    made[0].flush({
      field: 'contributors',
      values: [
        { value: 'Beck', count: 2 },
        { value: 'Bee Gees', count: 1 },
      ],
      truncated: false,
    });
    await advance(0);
    expect(options()).toEqual(['Beck', 'Bee Gees']);
  });

  it('S6.5.1: suggestion failure', async () => {
    await create('contributors');
    await type('be');
    await advance(200);
    requests()[0].flush(null, { status: 500, statusText: 'Server Error' });
    await advance(0);
    expect(options()).toEqual([]);
    await type('bec');
    await advance(200);
    expect(requests()).toHaveLength(1);
  });

  it('S6.5.1: no facet', async () => {
    await create(null);
    await type('be');
    await advance(200);
    http.expectNone(() => true);
    expect(options()).toEqual([]);
  });
});
