import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FieldDescriptor, MediaItem, MISSING_TAG } from '../media/media';
import { fakeItems } from '../testing/fake-media-adapter';
import { MediaTagsForm } from './tags-form';

const settle = async () => {
  await TestBed.inject(ApplicationRef).whenStable();
  await TestBed.inject(ApplicationRef).whenStable();
};

const setWidth = (width: number) => {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: width,
  });
  window.dispatchEvent(new Event('resize'));
};

/** The API's `FIELD_DESCRIPTORS`, as the web app maps them. */
const field = (
  key: string,
  label: string,
  group: string | undefined,
  kind: FieldDescriptor['kind'] = 'text',
  affectsPath = false,
): FieldDescriptor => ({ key, label, kind, group, affectsPath });

const FIELDS: FieldDescriptor[] = [
  field('title', 'Title', 'identity', 'text', true),
  field('album', 'Album', 'identity', 'text', true),
  field('albumartist', 'Album artist', 'identity', 'text', true),
  field('artist', 'Artists', 'identity'),
  field('composers', 'Composers', 'credits', 'list'),
  field('lyricists', 'Lyricists', 'credits', 'list'),
  field('year', 'Year', 'release', 'number'),
  field('track', 'Track', 'release', 'number'),
  field('tracktotal', 'Track total', 'release', 'number'),
  field('disc', 'Disc', 'release', 'number', true),
  field('disctotal', 'Disc total', 'release', 'number'),
  field('comp', 'Compilation', 'release', 'boolean'),
  field('genres', 'Genres', 'classification', 'list', true),
  field('language', 'Language', 'classification'),
  field('grouping', 'Grouping', 'classification'),
  field('mood', 'Mood', 'classification'),
  field('labels', 'Labels', 'classification', 'list'),
  field('legacy_id', 'Legacy ID', 'content'),
];

const LABELS = FIELDS.flatMap((f) =>
  f.key === 'artist' ? ['Main artists', 'Featured artists'] : [f.label],
);

async function create(
  fields: FieldDescriptor[] = FIELDS,
  missing: string[] = [],
): Promise<HTMLElement> {
  const item: MediaItem = {
    ...fakeItems()[0],
    tags: {},
    fields,
    check: {
      status: 'ok',
      issues: missing.map((key) => ({
        code: MISSING_TAG,
        field: key,
        message: 'A tag is missing',
      })),
    },
  };
  const fixture = TestBed.createComponent(MediaTagsForm);
  fixture.componentRef.setInput('item', item);
  fixture.autoDetectChanges();
  await settle();
  return fixture.nativeElement as HTMLElement;
}

const labelsIn = (el: Element) =>
  Array.from(el.querySelectorAll('rnf-field > label')).map((l) =>
    l.textContent?.trim(),
  );

const groups = (el: HTMLElement) =>
  Array.from(el.querySelectorAll('[role="group"]')).map((g) => ({
    name: el
      .querySelector(`#${g.getAttribute('aria-labelledby')}`)
      ?.textContent?.trim(),
    labels: labelsIn(g),
    heading: g.querySelector('h3')?.id === g.getAttribute('aria-labelledby'),
  }));

const fieldNamed = (el: HTMLElement, label: string) =>
  Array.from(el.querySelectorAll('rnf-field')).find(
    (f) => f.querySelector('label')?.textContent?.trim() === label,
  ) as HTMLElement;

describe('MediaTagsForm', () => {
  const width = window.innerWidth;
  afterEach(() => setWidth(width));

  it('S2.9.3: groups', async () => {
    const el = await create();
    expect(groups(el).map((g) => g.name)).toEqual([
      'Identity',
      'Credits',
      'Release',
      'Classification',
      'Content',
    ]);
    expect(groups(el).every((g) => g.heading)).toBe(true);
    expect(groups(el).map((g) => g.labels)).toEqual([
      ['Title', 'Album', 'Album artist', 'Main artists', 'Featured artists'],
      ['Composers', 'Lyricists'],
      ['Year', 'Track', 'Track total', 'Disc', 'Disc total', 'Compilation'],
      ['Genres', 'Language', 'Grouping', 'Mood', 'Labels'],
      ['Legacy ID'],
    ]);
  });

  it('S2.9.3: groups', async () => {
    const el = await create(
      [
        field('extra', 'Extra', undefined),
        ...FIELDS.filter((f) => f.group !== 'content'),
        field('odd', 'Odd', 'unknown'),
      ],
      ['title'],
    );
    const found = groups(el);
    expect(found[0]).toMatchObject({ name: 'Missing', labels: ['Title'] });
    expect(found.slice(1).flatMap((g) => g.labels)).not.toContain('Title');
    expect(found.map((g) => g.name)).not.toContain('Content');
    expect(labelsIn(el).slice(-2)).toEqual(['Extra', 'Odd']);
    expect(found.flatMap((g) => g.labels)).not.toContain('Extra');
    expect(found.flatMap((g) => g.labels)).not.toContain('Odd');
  });

  it('S2.9.3: two columns', async () => {
    setWidth(1024);
    const el = await create();
    const grids = () =>
      Array.from(el.querySelectorAll('[role="group"] > div.grid'));
    expect(grids().length).toBe(5);
    for (const grid of grids()) {
      expect(grid.classList).toContain('grid-cols-2');
      expect(grid.classList).toContain('gap-x-4');
    }
    for (const label of LABELS) {
      expect(
        fieldNamed(el, label as string).classList.contains('col-span-full'),
        label,
      ).toBe(
        [
          'Main artists',
          'Featured artists',
          'Composers',
          'Lyricists',
          'Genres',
        ].includes(label as string),
      );
    }
    expect(labelsIn(el)).toEqual(LABELS);

    setWidth(390);
    await settle();
    for (const grid of grids()) {
      expect(grid.classList).toContain('grid-cols-1');
      expect(grid.classList).not.toContain('grid-cols-2');
    }
  });

  it('S2.9.3: spacing', async () => {
    const el = await create(FIELDS, ['title']);
    const grids = Array.from(el.querySelectorAll('[role="group"] > div.grid'));
    expect(grids.length).toBe(6);
    for (const grid of grids) expect(grid.classList).toContain('gap-y-3');
  });

  it('S2.9.3: moves file', async () => {
    const el = await create();
    const hinted = Array.from(el.querySelectorAll('rnf-field')).filter((f) =>
      f.querySelector('.rnf-field-hint'),
    );
    expect(hinted.flatMap(labelsInField)).toEqual([
      'Title',
      'Album',
      'Album artist',
      'Disc',
      'Genres',
    ]);
    for (const f of hinted) {
      expect(f.querySelector('.rnf-field-hint')?.textContent?.trim()).toBe(
        'moves file',
      );
    }
    const title = fieldNamed(el, 'Title');
    const ids = title.querySelector('input')?.getAttribute('aria-describedby');
    expect(
      (ids ?? '')
        .split(' ')
        .map((id) => el.querySelector(`#${id}`)?.textContent?.trim()),
    ).toContain('moves file');
    expect(title.querySelector('label')?.textContent?.trim()).toBe('Title');
  });
});

function labelsInField(f: Element) {
  return [f.querySelector('label')?.textContent?.trim()];
}
