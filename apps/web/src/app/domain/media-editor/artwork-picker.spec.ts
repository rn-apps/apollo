import { Dialog } from '@angular/cdk/dialog';
import { ApplicationRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Invalidation, provideCommandRegistry } from '@rn-forge/ng/core';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { of } from 'rxjs';
import { LiveState } from '../../core/live/live-state';
import { BulkAdapter } from '../bulk-edit/bulk';
import {
  Capabilities,
  EditorTarget,
  MEDIA_ADAPTERS,
  MediaItem,
  Plan,
} from '../media/media';
import {
  createFakeMediaAdapter,
  FakeMediaAdapter,
  FakeMediaOptions,
  fakeItems,
} from '../testing/fake-media-adapter';
import { ALBUM_ADAPTER, AlbumAdapter } from './album-adapter';
import { AlbumSave, MediaEditor, provideMediaEditor } from './media-editor';

const stable = () => TestBed.inject(ApplicationRef).whenStable();
const settle = async () => {
  for (let i = 0; i < 3; i++) {
    await stable();
    await new Promise((r) => setTimeout(r));
  }
  await stable();
};

const button = (label: string) =>
  Array.from(document.body.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === label,
  ) as HTMLButtonElement | undefined;

async function click(label: string): Promise<void> {
  expect(button(label), `button ${label}`).toBeTruthy();
  button(label)?.click();
  await settle();
}

const picker = () =>
  document.body.querySelector('app-artwork-picker') as HTMLElement;
const fileInput = () =>
  picker().querySelector('input[type=file]') as HTMLInputElement;
const urlInput = () =>
  picker().querySelector('[aria-label="Artwork URL"]') as HTMLInputElement;
const image = () => picker().querySelector('img');
const error = () =>
  picker().querySelector('[data-testid="artwork-error"]')?.textContent?.trim();

const png = (name = 'cover.png') =>
  new File(['abcd'], name, { type: 'image/png' });

async function pick(file: File): Promise<void> {
  const input = fileInput();
  Object.defineProperty(input, 'files', {
    value: [file],
    configurable: true,
  });
  input.dispatchEvent(new Event('change'));
  await settle();
}

const [track42, inboxItem] = fakeItems();
const items: MediaItem[] = [
  { ...track42, artworkUrl: '/art/42.jpg' },
  { ...inboxItem, artworkUrl: '/art/inbox.jpg' },
];
const album = { kind: 'album', id: 'a' } as const;

const plan: Plan = {
  token: 'p1',
  refusals: [],
  items: [
    {
      target: { kind: 'track', id: 1 },
      before: { artwork: 'old' },
      after: { artwork: 'new' },
    },
  ],
};

const available = { available: true };

function fakeAlbums() {
  const setArtwork = vi.fn(
    (_t: unknown, _s: unknown, dryRun: boolean, _token?: string) =>
      of(dryRun ? plan : { jobId: 'j1' }),
  );
  const adapter: AlbumAdapter = {
    load: () =>
      of({
        target: album,
        title: 'Alpha',
        artist: 'Miles',
        artworkUrl: '/art/a',
        tracks: [
          { kind: 'track', id: 1 },
          { kind: 'track', id: 2 },
        ],
        annotationKey: null,
        albumartist: 'Miles',
        album: 'Alpha',
      }),
    capabilities: signal<Capabilities>({
      tags: available,
      artwork: available,
      clean: available,
      trim: available,
      replace: available,
      check: available,
    }),
    artworkFromUrl: signal(available),
    setArtwork: setArtwork as unknown as AlbumAdapter['setArtwork'],
    bulk: {
      common: () => Promise.resolve({ fields: [], values: {}, missing: [] }),
    } as unknown as BulkAdapter,
  };
  return { adapter, setArtwork };
}

/** The `setArtwork` calls' arguments. */
const writes = (adapter: FakeMediaAdapter) =>
  adapter.calls.filter((c) => c.op === 'setArtwork').map((c) => c.args);

describe('artwork picker', () => {
  let track: FakeMediaAdapter;
  let inbox: FakeMediaAdapter;
  let albums: ReturnType<typeof fakeAlbums>;
  let saved: AlbumSave[];

  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
  });

  function configure(trackOptions: FakeMediaOptions = {}): void {
    track = createFakeMediaAdapter({ items, ...trackOptions });
    inbox = createFakeMediaAdapter({ items });
    albums = fakeAlbums();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideCommandRegistry({}),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        provideMediaEditor(),
        { provide: MEDIA_ADAPTERS, useValue: { track, inbox } },
        { provide: ALBUM_ADAPTER, useValue: albums.adapter },
        { provide: LiveState, useValue: { lastFrames: signal(new Map()) } },
      ],
    });
    saved = [];
    TestBed.inject(MediaEditor).albumSaved.subscribe((s) => saved.push(s));
  }

  async function open(target: EditorTarget): Promise<void> {
    void TestBed.inject(MediaEditor).open(target);
    await settle();
    const tab = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="tab"]'),
    ).find((t) => t.textContent?.trim() === 'Artwork');
    tab?.click();
    await settle();
  }

  async function reopen(target: EditorTarget): Promise<void> {
    TestBed.inject(Dialog).closeAll();
    await settle();
    await open(target);
  }

  it('S4.5.1: three targets', async () => {
    configure();
    for (const [target, adapter] of [
      [track42.target, () => track],
      [inboxItem.target, () => inbox],
    ] as const) {
      await reopen(target);
      const file = png();
      await pick(file);
      await click('Apply');
      await click('Remove');
      await click('Apply');
      expect(writes(adapter())).toEqual([
        [{ file }, true],
        [{ file }, false, 'plan-1'],
        [null, true],
        [null, false, 'plan-2'],
      ]);
    }

    await reopen(album);
    expect(button('Remove')).toBeUndefined();
    const file = png();
    await pick(file);
    await click('Apply');
    expect(albums.setArtwork.mock.calls).toEqual([
      [album, { file }, true],
      [album, { file }, false, 'p1'],
    ]);
    expect(saved).toEqual([{ albumId: 'a', jobId: 'j1', trackId: 1 }]);
  });

  it('S4.5.1: unsaved edits', async () => {
    configure();
    await open(track42.target);
    expect(fileInput().disabled).toBe(false);
    const title = document.body.querySelector(
      'app-media-tags-form input',
    ) as HTMLInputElement;
    title.value = 'Changed';
    title.dispatchEvent(new Event('input'));
    await settle();
    expect(fileInput().disabled).toBe(true);
    expect(button('Replace artwork')?.disabled).toBe(true);
    expect(picker().textContent).toContain('Save or discard your edits first.');
  });

  it('S4.5.1: url disabled', async () => {
    const reason = 'iCloud Sync Library is active';
    configure({ artworkFromUrl: { available: false, reason } });
    await open(track42.target);
    expect(urlInput().disabled).toBe(true);
    expect(button('Fetch')?.disabled).toBe(true);
    expect(picker().textContent).toContain(reason);
    const file = png();
    await pick(file);
    expect(writes(track)).toEqual([[{ file }, true]]);

    await reopen(inboxItem.target);
    expect(urlInput().disabled).toBe(false);
    expect(button('Fetch')?.disabled).toBe(true);
    urlInput().value = ' https://example.test/a.jpg ';
    urlInput().dispatchEvent(new Event('input'));
    await settle();
    await click('Fetch');
    expect(writes(inbox)).toEqual([
      [{ url: 'https://example.test/a.jpg' }, true],
    ]);
  });

  it('S4.5.1: rejected file', async () => {
    configure();
    await open(track42.target);
    await pick(new File(['abcd'], 'notes.txt', { type: 'text/plain' }));
    expect(error()).toBe('Only JPEG or PNG images');

    const big = png('big.png');
    Object.defineProperty(big, 'size', { value: 10 * 1024 * 1024 + 1 });
    await pick(big);
    expect(error()).toBe('Artwork must be at most 10 MB');
    expect(writes(track)).toEqual([]);
  });

  it('S4.5.1: thumbnail', async () => {
    configure();
    await open(track42.target);
    expect(image()?.getAttribute('src')).toBe('/art/42.jpg?size=256');
  });

  it('S4.5.1: refresh', async () => {
    configure();
    await open(track42.target);
    image()?.dispatchEvent(new Event('error'));
    await settle();
    expect(image()).toBeNull();
    expect(picker().textContent).toContain('No embedded artwork');

    TestBed.inject(Invalidation).invalidate('tracks');
    await settle();
    expect(image()?.getAttribute('src')).toBe('/art/42.jpg?size=256&v=1');
  });
});
