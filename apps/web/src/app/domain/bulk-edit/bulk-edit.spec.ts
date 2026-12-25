import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import {
  ApplicationRef,
  createEnvironmentInjector,
  EnvironmentInjector,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRnfToasts, RnfTriState } from '@rn-forge/ng-tailwind';
import { MediaTarget } from '../media/media';
import { createFakeBulkAdapter } from '../testing/fake-bulk-adapter';
import { BULK_ADAPTERS, compileOperations, FieldDraft } from './bulk';
import { BulkEdit } from './bulk-edit';

const stable = () => TestBed.inject(ApplicationRef).whenStable();

async function settle(): Promise<void> {
  await stable();
  await stable();
}

const targets: MediaTarget[] = [
  { kind: 'track', id: 1 },
  { kind: 'track', id: 2 },
];

function setup() {
  const fake = createFakeBulkAdapter({
    items: [
      {
        target: targets[0],
        tags: { title: 'A', year: 1958, genres: ['Jazz'], comments: 'x' },
      },
      {
        target: targets[1],
        tags: { title: 'B', year: 1958, genres: ['Blues'], comments: 'y' },
      },
    ],
  });
  TestBed.configureTestingModule({
    providers: [
      provideRnfToasts({ closeLabel: 'Dismiss' }),
      { provide: BULK_ADAPTERS, useValue: { track: fake, inbox: fake } },
    ],
  });
  return fake;
}

function fieldInput(label: string): HTMLInputElement {
  const field = Array.from(document.body.querySelectorAll('rnf-field')).find(
    (f) => f.textContent?.includes(label),
  );
  const input = field?.querySelector('input');
  expect(input, `input ${label}`).toBeTruthy();
  return input as HTMLInputElement;
}

async function type(input: HTMLInputElement, value: string): Promise<void> {
  input.value = value;
  input.dispatchEvent(new Event('input'));
  await stable();
}

function button(label: string, root: ParentNode = document.body) {
  const found = Array.from(root.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === label || b.ariaLabel === label,
  );
  expect(found, `button ${label}`).toBeTruthy();
  return found as HTMLButtonElement;
}

function closeAll(): void {
  document.body.querySelectorAll('.cdk-overlay-container').forEach((c) => {
    c.replaceChildren();
  });
}

describe('BulkEdit', () => {
  afterEach(closeAll);

  it('S4.7.1: compile', () => {
    const fields = createFakeBulkAdapter({ items: [] });
    const states: Record<string, RnfTriState<FieldDraft>> = {
      genres: { state: 'set', value: ['Rock'] },
      year: { state: 'untouched' },
      comments: { state: 'delete' },
    };
    return fields.common([]).then(({ fields: descriptors }) => {
      expect(compileOperations(descriptors, states)).toEqual([
        { op: 'set', field: 'genres', value: ['Rock'] },
        { op: 'delete', field: 'comments' },
      ]);
      expect(
        compileOperations(descriptors, {
          year: { state: 'set', value: '1960' },
        }),
      ).toEqual([{ op: 'set', field: 'year', value: 1960 }]);
    });
  });

  it('S4.7.1: blank never clears', async () => {
    const fake = setup();
    void TestBed.inject(BulkEdit).open(targets);
    await settle();
    expect(document.body.textContent).toContain('x');
    expect(document.body.textContent).toContain('y');

    const input = fieldInput('Comments');
    await type(input, 'z');
    await type(input, '');

    expect(button('Save').disabled).toBe(true);
    expect(fake.calls.map((c) => c.op)).toEqual(['common']);
  });

  it('S4.7.1: dry run', async () => {
    const fake = setup();
    const opened = TestBed.inject(BulkEdit).open(targets);
    await settle();

    const chips = fieldInput('Genres');
    chips.value = 'Rock';
    chips.dispatchEvent(new Event('input'));
    chips.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await stable();
    button('Clear Comments').click();
    await stable();
    button('Save').click();
    await settle();

    const operations = [
      { op: 'set', field: 'genres', value: ['Rock'] },
      { op: 'delete', field: 'comments' },
    ];
    const applies = fake.calls.filter((c) => c.op === 'apply');
    expect(applies[0].args).toEqual([targets, operations, true]);

    const dialog = document.body.querySelector('app-dry-run-dialog');
    const rows = Array.from(dialog?.querySelectorAll('tbody tr') ?? []).map(
      (r) =>
        Array.from(r.querySelectorAll('td')).map((c) => c.textContent?.trim()),
    );
    expect(rows).toEqual([
      ['Track 1', 'comments', 'x', '—'],
      ['Track 1', 'genres', 'Jazz', 'Rock'],
      ['Track 2', 'comments', 'y', '—'],
      ['Track 2', 'genres', 'Blues', 'Rock'],
    ]);

    button('Apply', dialog as ParentNode).click();
    await settle();
    expect(await opened).toEqual({ batchId: 'bulk-batch-1' });
    expect(fake.calls.filter((c) => c.op === 'apply')[1].args).toEqual([
      targets,
      operations,
      false,
      'bulk-1',
    ]);
  });
  const problem = (detail: string) =>
    new HttpErrorResponse({
      status: 503,
      headers: new HttpHeaders({ 'Content-Type': 'application/problem+json' }),
      error: { title: 'Unavailable', status: 503, detail },
    });

  it('S6.2.3: load failure', async () => {
    const fake = setup();
    fake.common = () => Promise.reject(problem('Index is rebuilding'));
    void TestBed.inject(BulkEdit).open(targets);
    await settle();
    expect(document.body.textContent).toContain('Could not load the tags');
    expect(document.body.textContent).toContain('Index is rebuilding');
  });

  it('S6.2.3: save failure', async () => {
    const fake = setup();
    fake.apply = () => Promise.reject<never>(problem('Library is busy'));
    void TestBed.inject(BulkEdit).open(targets);
    await settle();
    await type(fieldInput('Comments'), 'z');
    button('Save').click();
    await settle();
    expect(document.body.querySelector('app-bulk-edit-panel')).toBeTruthy();
    expect(document.body.textContent).toContain('Could not save');
    expect(document.body.textContent).toContain('Library is busy');
    expect(button('Save').disabled).toBe(false);
  });

  it('S6.2.3: boolean and number', () => {
    const fields = [
      { key: 'comp', label: 'Compilation', kind: 'boolean' as const },
      { key: 'year', label: 'Year', kind: 'number' as const },
    ];
    expect(
      compileOperations(fields, {
        comp: { state: 'set', value: 'true' },
        year: { state: 'set', value: 'abc' },
      }),
    ).toEqual([{ op: 'set', field: 'comp', value: true }]);
    expect(
      compileOperations(fields, { comp: { state: 'set', value: 'false' } }),
    ).toEqual([{ op: 'set', field: 'comp', value: false }]);
  });

  it('S6.2.3: route adapter', async () => {
    const fake = createFakeBulkAdapter({ items: [] });
    TestBed.configureTestingModule({
      providers: [provideRnfToasts({ closeLabel: 'Dismiss' })],
    });
    const child = createEnvironmentInjector(
      [
        BulkEdit,
        { provide: BULK_ADAPTERS, useValue: { track: fake, inbox: fake } },
      ],
      TestBed.inject(EnvironmentInjector),
    );
    void child.get(BulkEdit).open(targets);
    await settle();
    expect(fieldInput('Title')).toBeTruthy();
    expect(fieldInput('Genres')).toBeTruthy();
  });

  it('S6.6.1: fields option', async () => {
    const fake = setup();
    void TestBed.inject(BulkEdit).open(targets, {
      fields: ['year', 'title', 'nope'],
    });
    await settle();
    const labels = Array.from(
      document.body.querySelectorAll('rnf-field label'),
    ).map((l) => l.textContent?.trim());
    expect(labels).toEqual(['Year', 'Title']);

    await type(fieldInput('Year'), '1960');
    button('Save').click();
    await settle();

    const [preview] = fake.calls.filter((c) => c.op === 'apply');
    expect(preview.args[1]).toEqual([
      { op: 'set', field: 'year', value: 1960 },
    ]);
  });
});
