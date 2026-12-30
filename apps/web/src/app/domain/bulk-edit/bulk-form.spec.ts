import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideApiClient } from '../../core/api-client';
import { MediaTarget } from '../media/media';
import { createFakeBulkAdapter } from '../testing/fake-bulk-adapter';
import { BulkAdapter, BulkCommon, BulkOperation } from './bulk';
import { BulkForm } from './bulk-form';

const stable = () => TestBed.inject(ApplicationRef).whenStable();

async function settle(): Promise<void> {
  await stable();
  await stable();
}

const first: MediaTarget[] = [{ kind: 'track', id: 1 }];
const second: MediaTarget[] = [{ kind: 'track', id: 2 }];

function create(
  adapter: BulkAdapter,
  targets: MediaTarget[],
  fields?: string[],
) {
  const fixture = TestBed.createComponent(BulkForm);
  fixture.componentRef.setInput('targets', targets);
  fixture.componentRef.setInput('adapter', adapter);
  fixture.componentRef.setInput('fields', fields);
  const emitted: BulkOperation[][] = [];
  fixture.componentInstance.operations.subscribe((ops) => emitted.push(ops));
  fixture.autoDetectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const input = () => el.querySelector('input') as HTMLInputElement;
  return {
    el,
    emitted,
    input,
    labels: () =>
      Array.from(el.querySelectorAll('rnf-field label')).map((l) =>
        l.textContent?.trim(),
      ),
    type: async (value: string) => {
      input().value = value;
      input().dispatchEvent(new Event('input'));
      await settle();
    },
    retarget: async (next: MediaTarget[]) => {
      fixture.componentRef.setInput('targets', next);
      await settle();
    },
  };
}

function deferred() {
  let resolve!: (common: BulkCommon) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<BulkCommon>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A bulk adapter whose `common` answers by target, when the spec says so. */
function byTarget() {
  const asked: (readonly MediaTarget[])[] = [];
  const answers = new Map<number, ReturnType<typeof deferred>>();
  const answer = (id: number) => {
    const found = answers.get(id) ?? deferred();
    answers.set(id, found);
    return found;
  };
  const adapter = {
    common: (targets: readonly MediaTarget[]) => {
      asked.push(targets);
      const [target] = targets;
      return answer(target.kind === 'track' ? target.id : 0).promise;
    },
  } as unknown as BulkAdapter;
  return {
    adapter,
    asked,
    resolve: async (id: number, title: string) => {
      answer(id).resolve({
        fields: [{ key: 'title', label: 'Title', kind: 'text' }],
        values: { title: { value: title } },
        missing: [],
      });
      await settle();
    },
    reject: async (id: number, message: string) => {
      answer(id).reject(new Error(message));
      await settle();
    },
  };
}

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? files(p) : [p];
  });
}

const targets: MediaTarget[] = [1, 2, 3].map((id) => ({ kind: 'track', id }));

/** A bulk adapter over text fields, of which `missing` are lacked by that many. */
function lacking(missing: BulkCommon['missing']): BulkAdapter {
  const keys = ['title', 'language', 'genres'];
  return {
    common: () =>
      Promise.resolve({
        fields: keys.map((key) => ({
          key,
          label: key[0].toUpperCase() + key.slice(1),
          kind: 'text' as const,
        })),
        values: Object.fromEntries(keys.map((key) => [key, { value: null }])),
        missing,
      }),
  } as unknown as BulkAdapter;
}

const checkboxes = (el: HTMLElement) =>
  Array.from(el.querySelectorAll<HTMLInputElement>('input[type=checkbox]'));

async function typeInto(el: HTMLElement, label: string, value: string) {
  const input = Array.from(el.querySelectorAll('rnf-field'))
    .find((f) => f.querySelector('label')?.textContent?.trim() === label)!
    .querySelector('input') as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('input'));
  await settle();
}

async function withHttp(): Promise<HttpTestingController> {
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

/** An adapter over one genres list field that no target has a value for. */
function listing(facet?: string): BulkAdapter {
  return {
    common: () =>
      Promise.resolve({
        fields: [{ key: 'genres', label: 'Genres', kind: 'list', facet }],
        values: { genres: { value: [] } },
        missing: [],
      }),
  } as unknown as BulkAdapter;
}

/** Types into the chips input and lets the suggestion debounce pass. */
async function typeChip(input: HTMLInputElement, value: string) {
  vi.useFakeTimers();
  input.dispatchEvent(new Event('focusin', { bubbles: true }));
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await vi.advanceTimersByTimeAsync(200);
}

const chipsInput = (el: HTMLElement) =>
  el.querySelector('rnf-chips-input input') as HTMLInputElement;

describe('BulkForm', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('S4.7.2: suggestions', async () => {
    const http = await withHttp();
    const form = create(listing('genres'), targets);
    await settle();

    await typeChip(chipsInput(form.el), 'Ja');
    http
      .expectOne((r) => r.url.startsWith('/v1/facets/genres'))
      .flush({
        field: 'genres',
        values: [{ value: 'Jazz', count: 2 }],
        truncated: false,
      });
    await vi.advanceTimersByTimeAsync(0);
    vi.useRealTimers();
    await settle();

    const options = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role=option]'),
    );
    expect(options.map((o) => o.textContent?.replace('+', '').trim())).toEqual([
      'Jazz',
    ]);
    options[0].click();
    await settle();

    expect(form.el.querySelector('rnf-chips-input')?.textContent).toContain(
      'Jazz',
    );
    expect(form.emitted[form.emitted.length - 1]).toEqual([
      { op: 'set', field: 'genres', value: ['Jazz'] },
    ]);
  });

  it('S4.7.2: one input', async () => {
    const root = join(process.cwd(), 'apps/web/src/app/domain');
    const bulk = readFileSync(join(root, 'bulk-edit/bulk-form.ts'), 'utf8');
    const single = readFileSync(
      join(root, 'media-editor/tags-form.ts'),
      'utf8',
    );
    expect(bulk).toContain('<app-suggest-chips');
    expect(single).toContain('<app-suggest-chips');
    expect(bulk).not.toContain('<rnf-chips-input');

    const http = await withHttp();
    const form = create(listing(), targets);
    await settle();

    await typeChip(chipsInput(form.el), 'Bop');
    chipsInput(form.el).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter' }),
    );
    await vi.advanceTimersByTimeAsync(200);
    http.expectNone((r) => r.url.startsWith('/v1/facets/'));
    vi.useRealTimers();
    await settle();

    expect(form.emitted[form.emitted.length - 1]).toEqual([
      { op: 'set', field: 'genres', value: ['Bop'] },
    ]);
  });

  it('S8.2.4: missing first', async () => {
    const form = create(
      lacking([
        { key: 'genres', count: 3 },
        { key: 'language', count: 2 },
      ]),
      targets,
    );
    await settle();
    const group = form.el.querySelector('fieldset')!;
    expect(group.querySelector('legend')?.textContent?.trim()).toBe('Missing');
    const inGroup = Array.from(group.querySelectorAll('rnf-field label')).map(
      (l) => l.textContent?.trim(),
    );
    expect(inGroup).toEqual(['Genres, missing on 3', 'Language, missing on 2']);
    expect(form.labels()).toEqual([...inGroup, 'Title']);
  });

  it('S8.2.4: only missing', async () => {
    const form = create(
      lacking([
        { key: 'genres', count: 3 },
        { key: 'language', count: 2 },
      ]),
      targets,
    );
    await settle();
    const [box, ...rest] = checkboxes(form.el);
    expect(rest).toEqual([]);
    expect(box.closest('label')?.textContent?.trim()).toBe(
      'Only where missing',
    );
    expect(box.checked).toBe(true);

    await typeInto(form.el, 'Language, missing on 2', 'eng');
    await typeInto(form.el, 'Genres, missing on 3', 'Jazz');
    const genres = { op: 'set', field: 'genres', value: 'Jazz' };
    const language = { op: 'set', field: 'language', value: 'eng' };
    expect(form.emitted[form.emitted.length - 1]).toEqual([
      { ...language, onlyMissing: true },
      genres,
    ]);

    box.click();
    await settle();
    expect(form.emitted[form.emitted.length - 1]).toEqual([language, genres]);
  });

  it('S8.2.4: nothing missing', async () => {
    const form = create(lacking([]), targets);
    await settle();
    expect(form.el.querySelector('fieldset')).toBeNull();
    expect(checkboxes(form.el)).toEqual([]);
    expect(form.labels()).toEqual(['Title', 'Language', 'Genres']);
  });

  it('S2.9.3: spacing', async () => {
    const form = create(lacking([{ key: 'genres', count: 3 }]), targets);
    await settle();
    const wrapper = form.el.querySelector(':scope > div') as HTMLElement;
    expect(wrapper.classList).toContain('gap-y-3');
    expect(wrapper.querySelectorAll('rnf-field').length).toBe(3);
    expect(wrapper.querySelector('fieldset')?.classList).toContain('gap-y-3');
  });

  it('S2.9.3: moves file in bulk', async () => {
    const keys = ['title', 'album', 'genres', 'language'];
    const form = create(
      {
        common: () =>
          Promise.resolve({
            fields: keys.map((key) => ({
              key,
              label: key,
              kind: 'text' as const,
              affectsPath: key !== 'language',
            })),
            values: Object.fromEntries(
              keys.map((key) => [key, { value: null }]),
            ),
            missing: [
              { key: 'genres', count: 3 },
              { key: 'language', count: 3 },
            ],
          }),
      } as unknown as BulkAdapter,
      targets,
    );
    await settle();
    const hints = Array.from(form.el.querySelectorAll('rnf-field')).map((f) => [
      f.querySelector('label')?.textContent?.trim(),
      f.querySelector('.rnf-field-hint')?.textContent?.trim() ?? null,
    ]);
    expect(hints).toEqual([
      ['genres, missing on 3', 'moves file'],
      ['language, missing on 3', null],
      ['title', 'moves file'],
      ['album', 'moves file'],
    ]);
  });

  it('S4.1.10: form', async () => {
    const fake = createFakeBulkAdapter({
      items: [{ target: first[0], tags: { title: 'A', year: 1958 } }],
    });
    const form = create(fake, first, ['year', 'title']);
    await settle();
    expect(form.labels()).toEqual(['Year', 'Title']);

    form.emitted.length = 0;
    await form.type('1960');
    expect(form.emitted).toEqual([[{ op: 'set', field: 'year', value: 1960 }]]);
  });

  it('S4.1.10: new targets', async () => {
    const fake = byTarget();
    const form = create(fake.adapter, first);
    await fake.resolve(1, 'First');
    await form.type('Edited');
    expect(form.emitted[form.emitted.length - 1]).toEqual([
      { op: 'set', field: 'title', value: 'Edited' },
    ]);

    await form.retarget(second);
    expect(form.emitted[form.emitted.length - 1]).toEqual([]);
    expect(fake.asked).toEqual([first, second]);

    await fake.resolve(2, 'Second');
    expect(form.input().value).toBe('Second');
    expect(form.emitted[form.emitted.length - 1]).toEqual([]);
  });

  it('S4.1.10: late answer', async () => {
    const fake = byTarget();
    const form = create(fake.adapter, first);
    await settle();
    await form.retarget(second);
    await fake.resolve(2, 'Second');
    await fake.resolve(1, 'First');
    expect(form.input().value).toBe('Second');
  });

  it('S4.1.10: load failure', async () => {
    const fake = byTarget();
    const form = create(fake.adapter, first);
    await fake.reject(1, 'Index is rebuilding');
    expect(form.el.textContent).toContain('Could not load the tags');
    expect(form.el.textContent).toContain('Index is rebuilding');

    await form.retarget(second);
    await fake.resolve(2, 'Second');
    expect(form.el.textContent).not.toContain('Could not load the tags');
    expect(form.el.textContent).not.toContain('Index is rebuilding');
  });

  it('S4.1.10: one form', () => {
    const root = join(process.cwd(), 'apps/web/src/app');
    const found = files(root)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
      .filter((f) => readFileSync(f, 'utf8').includes('<rnf-tri-state'))
      .map((f) =>
        f
          .slice(root.length + 1)
          .split('\\')
          .join('/'),
      );
    expect(found).toEqual(['domain/bulk-edit/bulk-form.ts']);
  });
});
