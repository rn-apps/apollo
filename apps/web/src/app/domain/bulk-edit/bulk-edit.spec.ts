import { ApplicationRef } from '@angular/core';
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
});
