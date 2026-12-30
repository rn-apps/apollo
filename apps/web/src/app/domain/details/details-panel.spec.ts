import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Dialog } from '@angular/cdk/dialog';
import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { EnvironmentProviders, Provider } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideCommandRegistry } from '@rn-forge/ng/core';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { Observable, of, Subject, throwError } from 'rxjs';
import { MISSING } from '../../core/format';
import { MEDIA_ADAPTERS, MediaItem, MISSING_TAG } from '../media/media';
import { MediaEditor, provideMediaEditor } from '../media-editor/media-editor';
import {
  fakeAdapters,
  FakeMediaOptions,
  fakeItems,
} from '../testing/fake-media-adapter';
import { Details, DETAILS_SOURCES, ItemAction, ItemTarget } from './details';
import { DetailsPanel } from './details-panel';
import { provideMediaDetails } from './media-details';

const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));

const [track42, inboxFile] = fakeItems();
const trackTarget: ItemTarget = track42.target;
const inboxTarget: ItemTarget = inboxFile.target;
const album = (id: string): ItemTarget => ({ kind: 'album', id });
const details = (title: string, extra: Partial<Details> = {}): Details => ({
  title,
  facts: [],
  actions: [],
  ...extra,
});

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? files(p) : [p];
  });
}

function mount(providers: (Provider | EnvironmentProviders)[]) {
  TestBed.configureTestingModule({ providers });
  const fixture: ComponentFixture<DetailsPanel> =
    TestBed.createComponent(DetailsPanel);
  const el = fixture.nativeElement as HTMLElement;
  const played: ItemTarget[] = [];
  const opened: ItemTarget[] = [];
  const edited: ItemTarget[] = [];
  fixture.componentInstance.played.subscribe((t) => played.push(t));
  fixture.componentInstance.opened.subscribe((t) => opened.push(t));
  fixture.componentInstance.edited.subscribe((t) => edited.push(t));
  /** Sets the target and renders, without waiting for the load. */
  const set = async (target: ItemTarget | null) => {
    fixture.componentRef.setInput('target', target);
    await fixture.whenStable();
  };
  /** Sets the target and waits past the delay. */
  const show = async (target: ItemTarget | null) => {
    await set(target);
    await wait();
    await fixture.whenStable();
  };
  const all = (selector: string) =>
    Array.from(el.querySelectorAll(selector)).map((e) => e.textContent?.trim());
  const button = (label: string) =>
    Array.from(el.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === label,
    );
  const click = async (label: string) => {
    button(label)!.click();
    await fixture.whenStable();
  };
  return {
    fixture,
    el,
    set,
    show,
    all,
    button,
    click,
    played,
    opened,
    edited,
    text: () => el.textContent ?? '',
    title: () => el.querySelector('h2')?.textContent?.trim(),
  };
}

function media(options: FakeMediaOptions = {}) {
  const adapters = fakeAdapters(options);
  const panel = mount([
    provideMediaDetails(),
    { provide: MEDIA_ADAPTERS, useValue: adapters },
  ]);
  const loads = () =>
    [...adapters.track.calls, ...adapters.inbox.calls].filter(
      (c) => c.op === 'load',
    );
  return { ...panel, adapters, loads };
}

function custom(load: (id: string) => Observable<Details>) {
  return mount([
    {
      provide: DETAILS_SOURCES,
      useValue: {
        album: {
          load: (t: ItemTarget) => load((t as { id: string }).id),
        },
      },
    },
  ]);
}

describe('details panel', () => {
  it('S4.9.1: shows an item', async () => {
    const p = media();
    await p.show(trackTarget);
    expect(p.title()).toBe('So What');
    expect(p.text()).toContain('♫');
    expect(p.all('dt')).toEqual([
      'Artist',
      'Album',
      'Format',
      'Length',
      'Quality',
      'Path',
    ]);
    expect(p.all('dd')).toEqual([
      'Miles Davis',
      'Kind of Blue',
      'FLAC',
      '3:45',
      '44.1 kHz',
      '/music/Miles Davis/Kind of Blue/So What.flac',
    ]);
    expect(p.text()).toContain('Checks pass');

    await p.show(inboxTarget);
    expect(p.title()).toBe('x');
    expect(p.all('dt')).toEqual([
      'Album',
      'Album artist',
      'Genres',
      'Composers',
      'Language',
      'File name',
      'Format',
      'Length',
      'Quality',
      'Size',
    ]);
    expect(p.all('dd')).toEqual([
      'Kind of Blue',
      'Missing',
      'Jazz',
      'Missing',
      'Missing',
      '01 x.flac',
      'FLAC',
      '3:45',
      '44.1 kHz',
      MISSING,
    ]);
  });

  it('S4.9.1: shows an item (check, blank title, artwork)', async () => {
    const item: MediaItem = {
      ...track42,
      title: ' ',
      artworkUrl: '/art/1',
      check: {
        status: 'warning',
        issues: [
          { code: 'a', message: 'First issue' },
          { code: 'b', message: 'Second issue' },
        ],
      },
    };
    const p = media({ items: [item] });
    await p.show(trackTarget);
    expect(p.title()).toBe('So What.flac');
    expect(p.text()).toContain('Check warnings');
    expect(p.all('li')).toEqual(['First issue', 'Second issue']);
    const dl = p.el.querySelector('dl')!;
    const li = p.el.querySelector('li')!;
    expect(
      dl.compareDocumentPosition(li) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(p.el.querySelector('img')?.getAttribute('src')).toBe(
      '/art/1?size=512',
    );
  });

  it('S4.9.1: any kind', async () => {
    const p = custom(() =>
      of(
        details('Kind of Blue', {
          subtitle: 'Miles Davis',
          facts: [
            { key: 'year', label: 'Year', value: '1959' },
            { key: 'tracks', label: 'Tracks', value: '5' },
          ],
          actions: ['open'],
        }),
      ),
    );
    await p.show(album('a1'));
    expect(p.title()).toBe('Kind of Blue');
    expect(p.text()).toContain('Miles Davis');
    expect(p.all('dt')).toEqual(['Year', 'Tracks']);
    expect(p.all('dd')).toEqual(['1959', '5']);
    expect(p.el.querySelector('app-artwork')).toBeNull();
    expect(p.el.querySelector('app-check-badge')).toBeNull();
    expect(p.all('button')).toEqual(['Open']);
    await p.click('Open');
    expect(p.opened).toEqual([album('a1')]);
  });

  it('S4.9.1: read-only', async () => {
    const p = media();
    await p.show(trackTarget);
    expect(p.title()).toBe('So What');
    expect(
      p.el.querySelector('input, select, textarea, [contenteditable]'),
    ).toBeNull();
  });

  it('S4.9.1: facts', async () => {
    const p = media();
    p.fixture.componentRef.setInput('facts', ['path', 'nope', 'artist']);
    await p.show(trackTarget);
    expect(p.all('dt')).toEqual(['Path', 'Artist']);
  });

  it('S4.9.1: nothing focused', async () => {
    const p = media();
    await p.show(null);
    expect(p.text()).toContain('Select a row to see its details');
    expect(p.loads()).toEqual([]);
    await p.show(trackTarget);
    expect(p.title()).toBe('So What');
    await p.set(null);
    expect(p.title()).toBeUndefined();
    expect(p.text()).toContain('Select a row to see its details');
  });

  it('S4.9.1: fast movement', async () => {
    const p = media();
    await p.set({ kind: 'track', id: 1 });
    await p.set({ kind: 'track', id: 2 });
    await p.show(trackTarget);
    expect(p.loads().map((c) => c.target)).toEqual([trackTarget]);
  });

  it('S4.9.1: fast movement (late answer)', async () => {
    const answers: Record<string, Subject<Details>> = {};
    const p = custom((id) => (answers[id] = new Subject<Details>()));
    await p.show(album('A'));
    expect(p.text().trim()).toBe('');
    answers['A'].next(details('A'));
    await p.fixture.whenStable();
    expect(p.title()).toBe('A');
    await p.show(album('B'));
    expect(answers['B']).toBeDefined();
    expect(p.title()).toBe('A');
    await p.show(album('C'));
    answers['C'].next(details('C'));
    await p.fixture.whenStable();
    expect(p.title()).toBe('C');
    answers['B'].next(details('B'));
    await p.fixture.whenStable();
    expect(p.title()).toBe('C');
  });

  it('S4.9.1: failure', async () => {
    const error = new HttpErrorResponse({
      status: 503,
      headers: new HttpHeaders({ 'Content-Type': 'application/problem+json' }),
      error: {
        title: 'Unavailable',
        status: 503,
        detail: 'Index is rebuilding',
      },
    });
    const p = custom((id) =>
      id === 'bad' ? throwError(() => error) : of(details(id)),
    );
    await p.show(album('one'));
    await p.show(album('bad'));
    expect(p.text()).toContain('Could not load the details');
    expect(p.text()).toContain('Index is rebuilding');
    expect(p.text()).not.toContain('one');
    await p.show(album('two'));
    expect(p.title()).toBe('two');
    expect(p.text()).not.toContain('Could not load the details');
  });

  it('S4.9.1: shared badges', async () => {
    const adapters = fakeAdapters();
    const p = mount([
      provideRouter([]),
      provideCommandRegistry({}),
      provideRnfToasts({ closeLabel: 'Dismiss' }),
      provideMediaEditor(),
      provideMediaDetails(),
      { provide: MEDIA_ADAPTERS, useValue: adapters },
    ]);
    await p.show(trackTarget);
    expect(p.el.querySelector('app-check-badge')).not.toBeNull();
    void TestBed.inject(MediaEditor).open(track42.target);
    await p.fixture.whenStable();
    await wait(0);
    await p.fixture.whenStable();
    expect(
      document.body.querySelector('app-media-editor-panel app-check-badge'),
    ).not.toBeNull();
    TestBed.inject(Dialog).closeAll();

    const root = join(process.cwd(), 'apps/web/src/app');
    const found = files(root)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
      .filter((f) => readFileSync(f, 'utf8').includes('Checks pass'))
      .map((f) =>
        f
          .slice(root.length + 1)
          .split('\\')
          .join('/'),
      );
    expect(found).toEqual(['domain/media/check-badge.ts']);
  });

  it('S4.9.1: actions', async () => {
    const p = media();
    await p.show(trackTarget);
    await p.click('Play');
    await p.click('Edit');
    expect(p.played).toEqual([trackTarget]);
    expect(p.edited).toEqual([trackTarget]);
    await p.set(inboxTarget);
    await p.click('Edit');
    expect(p.edited).toEqual([trackTarget, trackTarget]);
  });

  it('S4.9.1: actions (no audio)', async () => {
    const p = media({ items: [{ ...track42, audioUrl: null }] });
    await p.show(trackTarget);
    expect(p.button('Play')).toBeUndefined();
    expect(p.button('Edit')).toBeDefined();
  });

  it('S2.9.2: panel actions', async () => {
    const p = media();
    await p.show(trackTarget);
    const after = (a: string, b: Element) =>
      p.el.querySelector(a)!.compareDocumentPosition(b) &
      Node.DOCUMENT_POSITION_FOLLOWING;
    const play = p.button('Play')!;
    expect(after('h2', play)).toBeTruthy();
    expect(after('dl', play)).toBeFalsy();
  });

  it('S2.9.2: panel actions (none)', async () => {
    const p = custom(() => of(details('Bare')));
    await p.show(album('a1'));
    expect(p.title()).toBe('Bare');
    expect(
      [...p.el.querySelectorAll('section div')].filter(
        (d) => d.children.length === 0 && !d.textContent?.trim(),
      ),
    ).toEqual([]);
  });

  const action = (
    id: string,
    label: string,
    extra: Partial<ItemAction> = {},
  ): ItemAction => ({
    id,
    label,
    capability: () => ({ available: true }),
    run: vi.fn(),
    ...extra,
  });

  it('S4.9.5: page actions', async () => {
    const run = vi.fn();
    const actions = [action('a', 'First', { run }), action('b', 'Second')];
    const p = custom((id) =>
      of(
        details(id, {
          actions: id === 'bare' ? [] : ['play', 'open', 'edit'],
        }),
      ),
    );
    p.fixture.componentRef.setInput('actions', actions);
    await p.show(album('a1'));
    expect(p.all('button')).toEqual([
      'Play',
      'Open',
      'Edit',
      'First',
      'Second',
    ]);
    expect([...p.button('Play')!.parentElement!.classList]).toContain(
      'flex-wrap',
    );
    await p.click('First');
    expect(run).toHaveBeenCalledWith(album('a1'));

    await p.show(album('bare'));
    expect(p.all('button')).toEqual(['First', 'Second']);
  });

  it('S4.9.5: unavailable', async () => {
    const run = vi.fn();
    const p = custom((id) => of(details(id)));
    p.fixture.componentRef.setInput('actions', [
      action('a', 'First', {
        capability: () => ({ available: false, reason: 'Offline' }),
        run,
      }),
    ]);
    await p.show(album('a1'));
    const button = p.button('First')!;
    expect(button.getAttribute('aria-disabled')).toBe('true');
    button.focus();
    const ids = (button.getAttribute('aria-describedby') ?? '').split(' ');
    expect(
      ids.some((id) => document.getElementById(id)?.textContent === 'Offline'),
    ).toBe(true);
    await p.click('First');
    expect(run).not.toHaveBeenCalled();
  });

  const missingTag = (field: string, label: string) => ({
    code: MISSING_TAG,
    field,
    label,
    message: `${label} is missing`,
  });

  const staged = async (
    extra: Partial<MediaItem> = {},
    actions: ItemAction[] = [],
  ) => {
    const p = media({ items: [{ ...inboxFile, ...extra }] });
    p.fixture.componentRef.setInput('actions', actions);
    await p.show(inboxTarget);
    return p;
  };

  const needsTags: MediaItem['check'] = {
    status: 'warning',
    state: 'needs-tags',
    issues: [missingTag('title', 'Title'), missingTag('language', 'Language')],
  };
  const ready: MediaItem['check'] = {
    status: 'ok',
    state: 'ready',
    issues: [],
  };

  const cards = (el: HTMLElement) => [
    ...el.querySelectorAll('[data-testid=problem]'),
  ];
  const texts = (root: ParentNode, selector: string) =>
    [...root.querySelectorAll(selector)].map((e) => e.textContent?.trim());
  const fileHeading = (el: HTMLElement) =>
    [...el.querySelectorAll('h3')].find(
      (h) => h.textContent?.trim() === 'File',
    )!;

  it('S8.1.5: order', async () => {
    const p = await staged({ check: needsTags }, [action('a', 'Promote')]);
    const heading = fileHeading(p.el);
    expect(heading).toBeDefined();
    const nodes = [
      p.el.querySelector('app-artwork')!,
      p.el.querySelector('h2')!,
      p.button('Promote')!,
      cards(p.el)[0],
      [...p.el.querySelectorAll('dl')].find(
        (d) => !d.closest('[data-testid=problem]'),
      )!,
      heading,
    ];
    for (let i = 1; i < nodes.length; i++) {
      expect(
        nodes[i - 1].compareDocumentPosition(nodes[i]) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it('S8.1.5: missing tags', async () => {
    const p = await staged({ check: needsTags });
    expect(cards(p.el)).toHaveLength(1);
    expect(cards(p.el)[0].textContent).toContain('Missing tags');
    expect(texts(cards(p.el)[0], 'dt')).toEqual(['Title', 'Language']);
  });

  it('S8.1.5: unreadable', async () => {
    const p = await staged({
      check: {
        status: 'error',
        state: 'unreadable',
        issues: [{ code: 'unreadable', message: 'Not an audio file' }],
      },
    });
    expect(cards(p.el)).toHaveLength(1);
    expect(cards(p.el)[0].textContent).toContain('Unreadable');
    expect(cards(p.el)[0].textContent).toContain('Not an audio file');
    expect(p.all('dt')).not.toContain('Album');
  });

  it('S8.1.5: ready', async () => {
    const p = await staged({ check: ready });
    expect(p.text()).toContain('Ready');
    expect(cards(p.el)).toEqual([]);
    const badge = p.el.querySelector('app-check-badge')!;
    expect(
      badge.compareDocumentPosition(p.el.querySelector('dl')!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('S8.1.5: required tags', async () => {
    const p = await staged({
      check: ready,
      tags: {
        album: 'Kind of Blue',
        albumartist: ' ',
        genres: ['Jazz', 'Blues'],
        composers: [],
        language: null,
      },
    });
    const list = p.el.querySelector('dl')!;
    expect(texts(list, 'dt')).toEqual([
      'Album',
      'Album artist',
      'Genres',
      'Composers',
      'Language',
    ]);
    expect(texts(list, 'dd')).toEqual([
      'Kind of Blue',
      'Missing',
      'Jazz, Blues',
      'Missing',
      'Missing',
    ]);
    expect(
      [...list.querySelectorAll('dd')].map((d) =>
        d.classList.contains('text-danger'),
      ),
    ).toEqual([false, true, false, true, true]);
  });

  it('S8.1.5: file facts', async () => {
    const p = await staged({
      check: ready,
      sizeBytes: 2048,
      origin: { source: 'https://example.com/v', jobId: 'j1' },
    });
    const list = fileHeading(p.el)?.nextElementSibling;
    expect(list).toBeTruthy();
    expect(texts(list!, 'dt')).toEqual([
      'File name',
      'Format',
      'Length',
      'Quality',
      'Size',
      'Source',
      'Job',
    ]);
    expect(texts(list!, 'dd')[4]).toBe('2.0 KB');
  });
});
