import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideApiClient } from '../../core/api-client';
import { FilterForm } from './filter-form';
import { Filters } from './query-filters';

async function mount(filters: Filters, inputs: Record<string, unknown> = {}) {
  const fixture = TestBed.createComponent(FilterForm);
  fixture.componentRef.setInput('filters', filters);
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  const applied: unknown[] = [];
  const cancelled = vi.fn();
  fixture.componentInstance.applied.subscribe((f) => applied.push(f));
  fixture.componentInstance.cancelled.subscribe(cancelled);
  await fixture.whenStable();
  return { fixture, applied, cancelled };
}

const el = (fixture: ComponentFixture<unknown>) =>
  fixture.nativeElement as HTMLElement;
const button = (fixture: ComponentFixture<unknown>, text: string) =>
  Array.from(el(fixture).querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text,
  )!;
const inputs = (fixture: ComponentFixture<unknown>) =>
  Array.from(el(fixture).querySelectorAll('input'));

describe('filter form', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  it('S4.2.12: form', async () => {
    const { fixture, applied, cancelled } = await mount({
      genres: 'Jazz',
      year: '1959',
    });
    expect(
      Array.from(el(fixture).querySelectorAll('.rnf-field-label')).map((l) =>
        l.textContent?.trim(),
      ),
    ).toEqual(['Title', 'Artist', 'Album', 'Album artist', 'Genre', 'Year']);
    expect(inputs(fixture).map((i) => i.value)).toEqual([
      '',
      '',
      '',
      '',
      'Jazz',
      '1959',
    ]);

    const title = inputs(fixture)[0];
    title.value = 'So What';
    title.dispatchEvent(new Event('input'));
    button(fixture, 'Apply').click();
    expect(applied).toEqual([
      {
        filters: { title: 'So What', genres: 'Jazz', year: '1959' },
        exact: {},
      },
    ]);

    button(fixture, 'Clear filters').click();
    expect(applied[1]).toEqual({ filters: {}, exact: {} });

    button(fixture, 'Cancel').click();
    expect(cancelled).toHaveBeenCalledTimes(1);

    const empty = await mount({});
    const clear = button(empty.fixture, 'Clear filters');
    expect(
      clear.disabled || clear.getAttribute('aria-disabled') === 'true',
    ).toBe(true);
    clear.click();
    expect(empty.applied).toEqual([]);
  });

  const both = { exactFilters: ['genre', 'artist'] };

  async function type(
    fixture: ComponentFixture<unknown>,
    index: number,
    value: string,
  ) {
    const input = inputs(fixture)[index];
    input.dispatchEvent(new Event('focusin', { bubbles: true }));
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await fixture.whenStable();
  }
  const wait = () => new Promise((r) => setTimeout(r, 250));
  const options = () =>
    Array.from(document.body.querySelectorAll<HTMLElement>('[role=option]'));
  const facet = (field: string) => (r: { url: string }) =>
    r.url.startsWith(`/v1/facets/${field}`);
  async function answer(
    fixture: ComponentFixture<unknown>,
    field: string,
    values: string[],
  ) {
    const req = http.expectOne(facet(field));
    req.flush({
      field,
      values: values.map((value) => ({ value, count: 1 })),
      truncated: false,
    });
    await new Promise((r) => setTimeout(r));
    fixture.detectChanges();
    await fixture.whenStable();
    return new URL(req.request.urlWithParams, 'http://x').searchParams;
  }
  async function pick(fixture: ComponentFixture<unknown>, value: string) {
    options()
      .find((o) => o.textContent?.trim() === value)!
      .click();
    await fixture.whenStable();
  }
  const GENRE = 4;
  const ALBUM_ARTIST = 3;

  it('S4.2.15: suggestions', async () => {
    const { fixture } = await mount({});

    await type(fixture, GENRE, 'ro');
    await wait();
    await answer(fixture, 'genres', ['Rock']);
    expect(options().map((o) => o.textContent?.trim())).toEqual(['Rock']);

    await type(fixture, ALBUM_ARTIST, 'an');
    await wait();
    await answer(fixture, 'albumartist', ['Ann']);
    expect(options().map((o) => o.textContent?.trim())).toContain('Ann');

    await type(fixture, 0, 'so');
    await wait();
    http.expectNone(() => true);
  });

  it('S5.1.8: suggestions', async () => {
    const { fixture } = await mount({}, both);
    await type(fixture, GENRE, 'r');
    await type(fixture, GENRE, 'ro');
    http.expectNone(() => true);
    await wait();
    const params = await answer(fixture, 'genres', ['Rock', 'Romance']);
    expect(params.get('prefix')).toBe('ro');
    expect(options().map((o) => o.textContent?.trim())).toEqual([
      'Rock',
      'Romance',
    ]);

    await type(fixture, ALBUM_ARTIST, 'an');
    await wait();
    await answer(fixture, 'albumartist', ['Ann']);

    await type(fixture, 0, 'so');
    await wait();
    http.expectNone(() => true);
  });

  it('S5.1.8: exact', async () => {
    const picked = await mount({}, both);
    await type(picked.fixture, GENRE, 'ro');
    await wait();
    await answer(picked.fixture, 'genres', ['Rock']);
    await pick(picked.fixture, 'Rock');
    button(picked.fixture, 'Apply').click();
    expect(picked.applied).toEqual([{ filters: {}, exact: { genre: 'Rock' } }]);
    picked.fixture.destroy();

    const typed = await mount({}, both);
    await type(typed.fixture, GENRE, 'Rock');
    button(typed.fixture, 'Apply').click();
    expect(typed.applied).toEqual([{ filters: { genres: 'Rock' }, exact: {} }]);
  });

  it('S5.1.8: one value a field', async () => {
    const given = { ...both, exact: { genre: 'Rock' } };
    const { fixture, applied } = await mount({ genres: 'Ja' }, given);
    expect(inputs(fixture)[GENRE].value).toBe('Rock');
    button(fixture, 'Apply').click();
    expect(applied[0]).toEqual({
      filters: { genres: 'Ja' },
      exact: { genre: 'Rock' },
    });

    await type(fixture, GENRE, 'Pop');
    button(fixture, 'Apply').click();
    expect(applied[1]).toEqual({ filters: { genres: 'Pop' }, exact: {} });

    await type(fixture, GENRE, '');
    button(fixture, 'Apply').click();
    expect(applied[2]).toEqual({ filters: {}, exact: {} });
  });
});
