import { Dialog } from '@angular/cdk/dialog';
import { ApplicationRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideCommandRegistry } from '@rn-forge/ng/core';
import { provideRnfToasts, RnfToasts } from '@rn-forge/ng-tailwind';
import { of } from 'rxjs';
import type { AlbumAnnotationOut } from '../../api/client';
import { LiveState } from '../../core/live/live-state';
import { AnnotationsApi } from '../annotations/annotations-api';
import { BulkAdapter, BulkCommon } from '../bulk-edit/bulk';
import { UNDO_ADAPTER } from '../dry-run/dry-run-flow';
import { Capabilities, MEDIA_ADAPTERS, Plan } from '../media/media';
import {
  createFakeMediaAdapter,
  fakeItems,
} from '../testing/fake-media-adapter';
import { ALBUM_ADAPTER, AlbumAdapter, AlbumItem } from './album-adapter';
import { MediaEditor, provideMediaEditor } from './media-editor';

const settle = async () => {
  for (let i = 0; i < 3; i++) {
    await TestBed.inject(ApplicationRef).whenStable();
    await new Promise((r) => setTimeout(r));
  }
};
const panel = () =>
  document.body.querySelector('app-media-editor-panel') as HTMLElement;
const button = (label: string) =>
  [...document.body.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === label,
  ) as HTMLButtonElement;
const tab = (label: string) =>
  [...document.body.querySelectorAll<HTMLElement>('[role="tab"]')].find(
    (t) => t.textContent?.trim() === label,
  ) as HTMLElement;
const control = (scope: string, label: string) =>
  [...document.body.querySelectorAll(`${scope} rnf-field`)]
    .find((f) => f.querySelector('label')?.textContent?.trim() === label)!
    .querySelector('input, textarea') as HTMLInputElement;
const edition = () => control('app-annotation-form', 'Edition');
const year = () => control('app-bulk-form', 'Year');
const description = (el: Element) =>
  (el.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent)
    .join(' ');
const FIRST = 'Save or discard your edits first.';

async function press(el: HTMLElement): Promise<void> {
  el.click();
  await settle();
}

async function fill(input: HTMLInputElement, value: string): Promise<void> {
  input.value = value;
  input.dispatchEvent(new Event('input'));
  await settle();
}

const item = (annotationKey: string | null): AlbumItem => ({
  target: { kind: 'album', id: 'a' },
  title: 'Alpha',
  artist: 'Miles',
  artworkUrl: null,
  tracks: [{ kind: 'track', id: 1 }],
  annotationKey,
  albumartist: 'Miles',
  album: 'Alpha',
});

const stored: AlbumAnnotationOut = {
  albumKey: 'rock/a/x',
  albumartist: 'Miles',
  album: 'Alpha',
  exists: true,
  edition: null,
  catalogNumber: 'CL 1355',
  purchasedAt: null,
  notes: null,
  updatedAt: null,
};

const common: BulkCommon = {
  fields: [{ key: 'year', label: 'Year', kind: 'number' }],
  values: { year: { value: 1959 } },
  missing: [],
};

const plan: Plan = {
  token: 'p1',
  refusals: [],
  items: [
    {
      target: { kind: 'track', id: 1 },
      before: { edition: null },
      after: { edition: 'Legacy' },
    },
  ],
};

const capabilities = signal<Capabilities>({
  tags: { available: false, reason: 'The worker is stopped' },
  artwork: { available: false },
  clean: { available: false },
  trim: { available: false },
  replace: { available: false },
  check: { available: false },
});

describe('album about tab', () => {
  let loaded: AlbumItem;
  const annotations = {
    getAlbum: vi.fn(() => Promise.resolve(stored)),
    saveAlbum: vi.fn((_k: string, _v: unknown, token?: string) =>
      Promise.resolve(token ? { batchId: 'b1' } : plan),
    ),
    remove: vi.fn(),
  };
  const adapter = {
    load: () => of(loaded),
    capabilities,
    artworkFromUrl: signal({ available: false }),
    bulk: {
      common: () => Promise.resolve(common),
      apply: vi.fn(),
    } as unknown as BulkAdapter,
  } as unknown as AlbumAdapter;

  beforeEach(() => {
    vi.clearAllMocks();
    loaded = item('rock/a/x');
    capabilities.update((c) => ({ ...c, tags: { available: true } }));
  });

  afterEach(() => TestBed.inject(Dialog).closeAll());

  async function open(): Promise<void> {
    const media = createFakeMediaAdapter({ items: fakeItems() });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideCommandRegistry({}),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        provideMediaEditor(),
        { provide: LiveState, useValue: { lastFrames: signal(new Map()) } },
        { provide: MEDIA_ADAPTERS, useValue: { track: media, inbox: media } },
        { provide: ALBUM_ADAPTER, useValue: adapter },
        { provide: AnnotationsApi, useValue: annotations },
        { provide: UNDO_ADAPTER, useValue: {} },
      ],
    });
    void TestBed.inject(MediaEditor).open({ kind: 'album', id: 'a' }, [
      { kind: 'album', id: 'a' },
    ]);
    await settle();
  }

  it('S7.5.2: about tab', async () => {
    capabilities.update((c) => ({
      ...c,
      tags: { available: false, reason: 'The worker is stopped' },
    }));
    await open();
    await press(tab('About'));
    expect(annotations.getAlbum).toHaveBeenCalledWith('rock/a/x');
    expect(control('app-annotation-form', 'Catalogue number').value).toBe(
      'CL 1355',
    );
    expect(control('app-annotation-form', 'Purchased').placeholder).toBe(
      'Year or YYYY-MM-DD',
    );
    expect(control('app-annotation-form', 'Notes').value).toBe('');
    expect(panel().querySelector('app-annotation-form select')).toBeNull();
    expect(button('Delete annotation')).toBeTruthy();
    expect(button('Save').getAttribute('aria-disabled')).toBe('true');

    await fill(edition(), 'Legacy');
    await press(button('Save'));
    await press(button('Apply'));
    const values = {
      albumartist: 'Miles',
      album: 'Alpha',
      edition: 'Legacy',
      catalogNumber: 'CL 1355',
      purchasedAt: null,
      notes: null,
    };
    expect(annotations.saveAlbum.mock.calls).toEqual([
      ['rock/a/x', values],
      ['rock/a/x', values, 'p1'],
    ]);
    expect(TestBed.inject(RnfToasts).toasts()[0]?.options.action?.label).toBe(
      'Undo',
    );
    expect(panel()).toBeTruthy();
    expect(annotations.getAlbum).toHaveBeenCalledTimes(2);
    expect(button('Save').getAttribute('aria-disabled')).toBe('true');
  });

  it('S7.5.2: about tab is disabled without a key', async () => {
    loaded = item(null);
    await open();
    const about = tab('About');
    expect(about.getAttribute('aria-disabled')).toBe('true');
    expect(description(about)).toContain(
      'This album has no folder in the library',
    );
    expect(annotations.getAlbum).not.toHaveBeenCalled();
  });

  it('S7.5.2: one at a time', async () => {
    await open();
    await fill(year(), '1960');
    await press(tab('About'));
    expect(edition().matches(':disabled')).toBe(true);
    expect(panel().textContent).toContain(FIRST);

    await press(tab('Tags'));
    await fill(year(), '1959');
    await press(tab('About'));
    expect(edition().matches(':disabled')).toBe(false);
    expect(panel().textContent).not.toContain(FIRST);

    await fill(edition(), 'Legacy');
    await press(tab('Tags'));
    expect(year().matches(':disabled')).toBe(true);
    expect(panel().textContent).toContain(FIRST);

    await press(tab('About'));
    expect(edition().value).toBe('Legacy');
    await fill(edition(), '');
    await press(tab('Tags'));
    expect(year().matches(':disabled')).toBe(false);
    expect(panel().textContent).not.toContain(FIRST);
  });
});
