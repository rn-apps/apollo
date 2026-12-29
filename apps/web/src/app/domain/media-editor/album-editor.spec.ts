import { Dialog } from '@angular/cdk/dialog';
import { ApplicationRef, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideCommandRegistry } from '@rn-forge/ng/core';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { defer, of, throwError } from 'rxjs';
import type { JobState } from '../../api/client';
import type { JobFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { BulkAdapter, BulkCommon } from '../bulk-edit/bulk';
import { Capabilities, MEDIA_ADAPTERS, Plan } from '../media/media';
import {
  createFakeMediaAdapter,
  fakeItems,
} from '../testing/fake-media-adapter';
import {
  ALBUM_ADAPTER,
  ALBUM_FIELDS,
  AlbumAdapter,
  AlbumItem,
} from './album-adapter';
import { AlbumSave, MediaEditor, provideMediaEditor } from './media-editor';

@Component({ selector: 'app-test-blank', template: '' })
class Blank {}

const stable = () => TestBed.inject(ApplicationRef).whenStable();
const settle = async () => {
  for (let i = 0; i < 3; i++) {
    await stable();
    await new Promise((r) => setTimeout(r));
  }
  await stable();
};
const text = () => document.body.textContent ?? '';
const panel = () =>
  document.body.querySelector('app-media-editor-panel') as HTMLElement;
const panels = () => document.body.querySelectorAll('app-media-editor-panel');
const h2 = () => panel().querySelector('h2')?.textContent?.trim();
const buttons = () => Array.from(document.body.querySelectorAll('button'));
const button = (label: string) =>
  buttons().find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
const tabs = () =>
  Array.from(document.body.querySelectorAll<HTMLElement>('[role="tab"]'));
const labels = () =>
  Array.from(document.body.querySelectorAll('app-bulk-form rnf-field label'));
const field = (label: string) => {
  const found = Array.from(
    document.body.querySelectorAll('app-bulk-form rnf-field'),
  ).find(
    (f) => f.querySelector('label')?.textContent?.trim() === label,
  ) as HTMLElement;
  return found.querySelector('input') as HTMLInputElement;
};
const progress = () => document.body.querySelector('app-job-progress');
const description = (el: Element) =>
  (el.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent);

async function click(label: string): Promise<void> {
  expect(button(label), `button ${label}`).toBeTruthy();
  button(label).click();
  await settle();
}

async function type(label: string, value: string): Promise<void> {
  const input = field(label);
  input.value = value;
  input.dispatchEvent(new Event('input'));
  await settle();
}

const item = (id: string, title: string): AlbumItem => ({
  target: { kind: 'album', id },
  title,
  artist: `${title} artist`,
  artworkUrl: `/art/${id}`,
  tracks: [
    { kind: 'track', id: 1 },
    { kind: 'track', id: 2 },
  ],
  annotationKey: 'rock/a/x',
  albumartist: `${title} artist`,
  album: title,
});
const items: Record<string, AlbumItem> = {
  a: item('a', 'Alpha'),
  b: item('b', 'Beta'),
};
const albumA = { kind: 'album', id: 'a' } as const;
const albumB = { kind: 'album', id: 'b' } as const;

const common: BulkCommon = {
  fields: [
    { key: 'title', label: 'Title', kind: 'text' },
    { key: 'album', label: 'Album', kind: 'text' },
    { key: 'albumartist', label: 'Album artist', kind: 'text' },
    { key: 'year', label: 'Year', kind: 'number' },
    { key: 'disctotal', label: 'Discs', kind: 'number' },
    { key: 'genres', label: 'Genres', kind: 'list' },
    { key: 'comp', label: 'Compilation', kind: 'boolean' },
    { key: 'labels', label: 'Labels', kind: 'list' },
  ],
  values: {
    title: { value: 'So What' },
    album: { value: 'Alpha' },
    albumartist: { value: 'Miles' },
    year: { value: 1959 },
    disctotal: { mixed: ['2 different values'] },
    genres: { value: [] },
    comp: { value: false },
    labels: { value: [] },
  },
  missing: [],
};

const plan: Plan = {
  token: 'p1',
  refusals: [],
  items: [
    {
      target: { kind: 'track', id: 1 },
      before: { year: 1959 },
      after: { year: 1960 },
    },
  ],
};

const lastFrames = signal(new Map<string, JobFrame>());
const jobFrame = (state: JobState, error: string | null = null): JobFrame => ({
  id: 'j1',
  type: 'bulk_edit',
  state,
  progress: 1,
  progressNote: null,
  error,
  createdAt: '2026-01-01T00:00:00Z',
  startedAt: null,
  finishedAt: null,
});
const end = async (state: JobState, error: string | null = null) => {
  lastFrames.set(new Map([['j1', jobFrame(state, error)]]));
  await settle();
};

const unavailable = (reason: string) => ({ available: false, reason });
const capabilities = signal<Capabilities>({
  tags: { available: true },
  artwork: unavailable('Album artwork cannot be changed yet'),
  clean: unavailable('Tags are cleaned one track at a time'),
  trim: unavailable('no'),
  replace: unavailable('no'),
  check: unavailable('no'),
});

function fakeAlbums() {
  const loads: string[] = [];
  const failing = new Set<string>();
  const apply = vi.fn(
    (_t: unknown, _o: unknown, dryRun: boolean): Promise<unknown> =>
      Promise.resolve(dryRun ? plan : { jobId: 'j1' }),
  );
  const adapter: AlbumAdapter = {
    load: (id) =>
      defer(() => {
        loads.push(id);
        return failing.has(id)
          ? throwError(() => new Error('The index is broken'))
          : of(items[id]);
      }),
    capabilities,
    artworkFromUrl: signal({ available: true }),
    setArtwork: vi.fn((_t: unknown, _s: unknown, dryRun: boolean) =>
      of(dryRun ? plan : { jobId: 'j1' }),
    ) as unknown as AlbumAdapter['setArtwork'],
    bulk: {
      common: () => Promise.resolve(common),
      apply,
    } as unknown as BulkAdapter,
  };
  return { adapter, loads, failing, apply };
}

describe('album editor', () => {
  let albums: ReturnType<typeof fakeAlbums>;
  let saved: AlbumSave[];

  beforeEach(() => {
    lastFrames.set(new Map());
    albums = fakeAlbums();
  });

  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
  });

  const providers = () => {
    const media = createFakeMediaAdapter({ items: fakeItems() });
    return [
      provideMediaEditor(),
      { provide: MEDIA_ADAPTERS, useValue: { track: media, inbox: media } },
      { provide: ALBUM_ADAPTER, useValue: albums.adapter },
    ];
  };
  const base = () => [
    provideCommandRegistry({}),
    provideRnfToasts({ closeLabel: 'Dismiss' }),
    { provide: LiveState, useValue: { lastFrames } },
  ];

  async function open(
    list: readonly (typeof albumA | typeof albumB)[] = [albumA],
  ): Promise<void> {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), ...base(), ...providers()],
    });
    const editor = TestBed.inject(MediaEditor);
    saved = [];
    editor.albumSaved.subscribe((s) => saved.push(s));
    void editor.open(list[0], list);
    await settle();
  }

  const saveEdit = async (label: string, value: string) => {
    await type(label, value);
    await click('Save');
    await click('Apply');
  };

  it('S4.1.9: album target', async () => {
    await open([albumA, albumB]);
    expect(panels().length).toBe(1);
    expect(h2()).toBe('Alpha');
    expect(panel().textContent).toContain('Alpha artist');
    expect(panel().querySelector('app-artwork img')?.getAttribute('src')).toBe(
      '/art/a?size=256',
    );
    expect(panel().querySelector('app-check-badge')).toBeNull();
    expect(
      panel().querySelector(
        ':is([aria-label="Play preview"], [aria-label="Pause preview"])',
      ),
    ).toBeNull();

    await click('Next');
    expect(h2()).toBe('Beta');

    await type('Year', '1960');
    await click('Previous');
    expect(text()).toContain('Discard changes?');
    await click('Keep editing');
    expect(h2()).toBe('Beta');
  });

  it('S4.1.9: album fields', async () => {
    await open();
    expect(labels().map((l) => l.textContent?.trim())).toEqual([
      'Album',
      'Album artist',
      'Year',
      'Discs',
      'Genres',
      'Compilation',
      'Labels',
    ]);
    expect(ALBUM_FIELDS.length).toBe(7);
    expect(field('Discs').closest('rnf-tri-state')?.innerHTML).toContain(
      'Mixed',
    );
  });

  it('S4.1.9: what an album lacks', async () => {
    await open();
    expect(tabs().map((t) => t.textContent?.trim())).toEqual([
      'Tags',
      'Artwork',
      'About',
    ]);
    const artwork = tabs()[1];
    expect(artwork.getAttribute('aria-disabled')).toBe('true');
    expect(description(artwork)).toContain(
      'Album artwork cannot be changed yet',
    );
    const clean = button('Clean tags');
    expect(clean.getAttribute('aria-disabled')).toBe('true');
    expect(description(clean)).toContain(
      'Tags are cleaned one track at a time',
    );
  });

  it('S4.1.9: save', async () => {
    await open();
    await saveEdit('Year', '1960');
    const operations = [{ op: 'set', field: 'year', value: 1960 }];
    expect(albums.apply.mock.calls).toEqual([
      [items['a'].tracks, operations, true],
      [items['a'].tracks, operations, false, 'p1'],
    ]);
    expect(progress()).toBeTruthy();
    expect(progress()?.textContent).toContain('Edit album');
    expect(document.body.querySelector('app-job-dialog')).toBeNull();
    expect(field('Year').matches(':disabled')).toBe(true);
    expect(button('Save').disabled).toBe(true);
    expect(saved).toEqual([{ albumId: 'a', jobId: 'j1', trackId: 1 }]);

    const before = albums.loads.length;
    await end('succeeded');
    expect(albums.loads.length).toBe(before + 1);
    expect(panels().length).toBe(1);
    expect(progress()).toBeNull();
    expect(field('Year').matches(':disabled')).toBe(false);
  });

  const lateApply = () => {
    let resolve!: () => void;
    const late = new Promise<unknown>((r) => {
      resolve = () => r({ jobId: 'j1' });
    });
    albums.apply.mockImplementation((_t, _o, dryRun) =>
      dryRun ? Promise.resolve(plan) : late,
    );
    return async () => {
      resolve();
      await settle();
    };
  };

  it('S4.1.9: moved while applying', async () => {
    const resolve = lateApply();
    await open([albumA, albumB]);
    await saveEdit('Album', 'Renamed');
    await click('Next');
    await click('Discard');
    expect(h2()).toBe('Beta');
    await resolve();
    expect(progress()).toBeNull();
    expect(saved).toEqual([{ albumId: 'a', jobId: 'j1', trackId: 1 }]);

    await end('succeeded');
    expect(panels().length).toBe(1);
    expect(h2()).toBe('Beta');
  });

  it('S4.1.9: rename closes', async () => {
    await open();
    await saveEdit('Album', 'Renamed');
    await end('succeeded');
    expect(panels().length).toBe(0);
  });

  it('S4.1.9: job failed', async () => {
    await open();
    await saveEdit('Year', '1960');
    await end('failed', 'Disk is full');
    expect(progress()?.textContent).toContain('Disk is full');
    expect(field('Year').value).toBe('1960');
    expect(field('Year').matches(':disabled')).toBe(false);
    expect(button('Save').disabled).toBe(false);
    await click('Close');
    expect(text()).toContain('Discard changes?');
  });

  it('S4.1.9: load failure', async () => {
    albums.failing.add('a');
    await open([albumA, albumB]);
    expect(text()).toContain('Could not load the album');
    expect(text()).toContain('The index is broken');
    await click('Next');
    expect(h2()).toBe('Beta');
    expect(text()).not.toContain('Could not load the album');
  });

  it('S4.1.9: url', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'albums', component: Blank, providers: providers() },
        ]),
        ...base(),
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/albums?item=album:a');
    await settle();
    expect(h2()).toBe('Alpha');
    await click('Close');
    await settle();
    expect(panels().length).toBe(0);
    expect(TestBed.inject(Router).url).toBe('/albums');
  });
});
