import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Dialog } from '@angular/cdk/dialog';
import {
  HttpErrorResponse,
  HttpHeaders,
  provideHttpClient,
} from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import {
  ApplicationInitStatus,
  ApplicationRef,
  Component,
  signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  formatShortcut,
  Invalidation,
  provideCommandRegistry,
} from '@rn-forge/ng/core';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { map, of, Subject, throwError } from 'rxjs';
import { provideApiClient } from '../../core/api-client';
import type { JobFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import {
  MEDIA_ADAPTERS,
  MediaAdapter,
  MediaItem,
  MediaQuality,
  MediaTarget,
  MISSING_TAG,
  PATH_MISMATCH,
} from '../media/media';
import { Player } from '../player/player';
import { Relocate } from '../relocate/relocate';
import {
  createFakeMediaAdapter,
  fakeAdapters as makeFakeAdapters,
  fakeItems,
} from '../testing/fake-media-adapter';
import { MediaEditor, provideMediaEditor } from './media-editor';
import { MediaEditorPanel } from './media-editor-panel';

@Component({ selector: 'app-test-blank', template: '' })
class Blank {}

const stable = () => TestBed.inject(ApplicationRef).whenStable();
const settle = async () => {
  await stable();
  await stable();
};
const text = () => document.body.textContent ?? '';
const panels = () => document.body.querySelectorAll('app-media-editor-panel');
const h2 = () => document.body.querySelector('h2')?.textContent?.trim();
const tabTexts = () =>
  Array.from(document.body.querySelectorAll('[role="tab"]')).map((t) =>
    t.textContent?.trim(),
  );
const tabNamed = (label: string) =>
  Array.from(document.body.querySelectorAll<HTMLElement>('[role="tab"]')).find(
    (t) => t.textContent?.trim() === label,
  ) as HTMLElement;

async function click(label: string): Promise<void> {
  const button = Array.from(document.body.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === label,
  );
  expect(button, `button ${label}`).toBeTruthy();
  button?.click();
  await settle();
}

const mac = /Mac|iPod|iPhone|iPad/.test(navigator.platform);
async function mod(key: string): Promise<void> {
  document.body.dispatchEvent(
    new KeyboardEvent('keydown', {
      key,
      code: key,
      metaKey: mac,
      ctrlKey: !mac,
      bubbles: true,
    }),
  );
  await settle();
}

const track = (id: number): MediaTarget => ({ kind: 'track', id });
const [track42, inboxItem] = fakeItems();
const items: MediaItem[] = [
  {
    ...track42,
    artworkUrl: '/art/42.jpg',
    check: {
      status: 'warning',
      issues: [{ code: 'path', message: 'Path disagrees' }],
    },
  },
  inboxItem,
  ...[
    [1, 'One'],
    [2, 'Two'],
    [3, 'Three'],
  ].map(([id, title]) => ({
    ...track42,
    target: track(id as number),
    title: title as string,
  })),
];
const mismatched = {
  ...track42,
  check: {
    status: 'warning' as const,
    issues: [{ code: PATH_MISMATCH, message: 'Path disagrees with tags' }],
  },
};
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? files(p) : [p];
  });
}
const adapters = () => ({
  track: createFakeMediaAdapter({ items }),
  inbox: createFakeMediaAdapter({ items }),
});

describe('MediaEditor', () => {
  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
  });

  function configure(
    value: Record<MediaTarget['kind'], MediaAdapter> = adapters(),
  ): void {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideCommandRegistry({}),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        provideMediaEditor(),
        { provide: MEDIA_ADAPTERS, useValue: value },
      ],
    });
  }

  it('S4.1.2: same panel both kinds', async () => {
    configure();
    const editor = TestBed.inject(MediaEditor);
    const expected = ['Tags', 'Artwork', 'Trim', 'Replace', 'Checks'];
    for (const [target, title] of [
      [track42.target, 'So What'],
      [inboxItem.target, 'x'],
    ] as const) {
      void editor.open(target);
      await settle();
      expect(panels().length).toBe(1);
      expect(h2()).toBe(title);
      expect(tabTexts()).toEqual(expected);
      for (const tab of Array.from(
        document.body.querySelectorAll('[role="tab"]'),
      )) {
        expect(tab.getAttribute('aria-disabled')).not.toBe('true');
        expect(tab.hasAttribute('disabled')).toBe(false);
      }
      await click('Close');
      expect(panels().length).toBe(0);
    }
  });

  it('S4.1.2: url opens', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'library',
            component: Blank,
            providers: [
              provideMediaEditor(),
              { provide: MEDIA_ADAPTERS, useValue: adapters() },
            ],
          },
        ]),
        provideCommandRegistry({}),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/library?item=track:42');
    await settle();
    expect(h2()).toBe('So What');
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await settle();
    await settle();
    expect(panels().length).toBe(0);
    expect(TestBed.inject(Router).url).toBe('/library');
    await settle();
    await settle();
    expect(panels().length).toBe(0);
  });

  it('S4.1.2: only the shown route opens the panel', async () => {
    const left = adapters();
    const shown = adapters();
    const route = (path: string, value: typeof left) => ({
      path,
      component: Blank,
      providers: [
        provideMediaEditor(),
        { provide: MEDIA_ADAPTERS, useValue: value },
      ],
    });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([route('library', left), route('inbox', shown)]),
        provideCommandRegistry({}),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
      ],
    });
    const loadLeft = vi.spyOn(left.track, 'load');
    const loadShown = vi.spyOn(shown.track, 'load');
    const harness = await RouterTestingHarness.create();
    // A route's injector outlives its page.
    await harness.navigateByUrl('/library');
    await harness.navigateByUrl('/inbox');
    await harness.navigateByUrl('/inbox?item=track:42');
    await settle();
    expect(panels().length).toBe(1);
    expect(loadShown).toHaveBeenCalled();
    expect(loadLeft).not.toHaveBeenCalled();
  });

  it('S4.1.2: previous and next', async () => {
    configure();
    const editor = TestBed.inject(MediaEditor);
    void editor.open(track(2), [track(1), track(2), track(3)]);
    await settle();
    await mod('ArrowDown');
    expect(h2()).toBe('Three');
    expect(editor.current()).toEqual({ kind: 'track', id: 3 });
    await mod('ArrowDown');
    expect(h2()).toBe('Three');
    await mod('ArrowUp');
    await mod('ArrowUp');
    expect(h2()).toBe('One');

    const panel = TestBed.inject(Dialog).openDialogs[0]
      .componentInstance as MediaEditorPanel;
    panel.dirty.set(true);
    await settle();
    await mod('ArrowDown');
    expect(text()).toContain('Discard changes?');
    await click('Keep editing');
    expect(h2()).toBe('One');
    await mod('ArrowDown');
    await click('Discard');
    expect(h2()).toBe('Two');
    expect(panel.dirty()).toBe(false);
  });

  const navButton = (label: 'Previous' | 'Next') =>
    Array.from(
      document.body.querySelectorAll<HTMLButtonElement>(
        'app-media-editor-panel button',
      ),
    ).find((b) => b.textContent?.trim() === label) as HTMLButtonElement;

  const openThree = async (id: number) => {
    configure();
    void TestBed.inject(MediaEditor).open(track(id), [
      track(1),
      track(2),
      track(3),
    ]);
    await settle();
  };

  it('S4.1.7: buttons', async () => {
    await openThree(2);
    await click('Next');
    expect(h2()).toBe('Three');
    await click('Previous');
    await click('Previous');
    expect(h2()).toBe('One');

    const panel = TestBed.inject(Dialog).openDialogs[0]
      .componentInstance as MediaEditorPanel;
    panel.dirty.set(true);
    await settle();
    await click('Next');
    expect(text()).toContain('Discard changes?');
    await click('Keep editing');
    expect(h2()).toBe('One');
    await click('Next');
    await click('Discard');
    expect(h2()).toBe('Two');

    for (const [label, shortcut] of [
      ['Previous', '$mod+ArrowUp'],
      ['Next', '$mod+ArrowDown'],
    ] as const) {
      const description = (
        navButton(label).getAttribute('aria-describedby') ?? ''
      )
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ');
      expect(description).toContain(formatShortcut(shortcut));
    }
  });

  it('S4.1.7: ends', async () => {
    await openThree(1);
    expect(navButton('Previous').hasAttribute('disabled')).toBe(true);
    expect(navButton('Next').hasAttribute('disabled')).toBe(false);
    await click('Next');
    await click('Next');
    expect(navButton('Previous').hasAttribute('disabled')).toBe(false);
    expect(navButton('Next').hasAttribute('disabled')).toBe(true);
    await click('Close');

    void TestBed.inject(MediaEditor).open(track(1));
    await settle();
    expect(h2()).toBe('One');
    expect(navButton('Previous')).toBeUndefined();
    expect(navButton('Next')).toBeUndefined();
  });

  it('S4.1.7: focus kept', async () => {
    await openThree(1);
    await click('Next');
    expect(document.activeElement).toBe(navButton('Next'));
    await click('Next');
    expect(h2()).toBe('Three');
    expect(document.activeElement).toBe(navButton('Previous'));
    await mod('ArrowUp');
    await mod('ArrowUp');
    expect(h2()).toBe('One');
    expect(document.activeElement).toBe(navButton('Next'));
  });

  it('S4.1.7: dialog name', async () => {
    await openThree(2);
    const id = document.body
      .querySelector('cdk-dialog-container')
      ?.getAttribute('aria-labelledby') as string;
    expect(document.getElementById(id)?.textContent?.trim()).toBe('Two');
  });

  it('S4.1.7: opening focus', async () => {
    // jsdom has no layout, so CDK would find nothing focusable on opening.
    const rects = vi
      .spyOn(Element.prototype, 'getClientRects')
      .mockReturnValue([{}] as unknown as DOMRectList);
    try {
      await openThree(2);
      expect(document.activeElement).toBe(tabNamed('Tags'));
    } finally {
      rects.mockRestore();
    }
  });

  it('S4.1.2: header', async () => {
    configure();
    const editor = TestBed.inject(MediaEditor);
    void editor.open(track42.target);
    await settle();
    const root = document.body.querySelector('app-media-editor-panel');
    expect(root?.querySelector('img')?.getAttribute('src')).toBe(
      '/art/42.jpg?size=256',
    );
    expect(root?.querySelector('h2')?.textContent?.trim()).toBe('So What');
    expect(root?.textContent).toContain('Miles Davis');
    expect(root?.textContent).toContain('FLAC · 44.1 kHz');
    expect(root?.textContent).toContain('Check warnings');
    await click('Close');

    void editor.open(inboxItem.target);
    await settle();
    const inbox = document.body.querySelector('app-media-editor-panel');
    expect(inbox?.querySelector('img')).toBeNull();
    expect(inbox?.textContent).toContain('Checks pass');
  });

  it('S7.7.2: drawer', async () => {
    const withArt = [1, 2].map((id) => ({
      ...track42,
      target: track(id),
      artworkUrl: `/art/${id}`,
    }));
    const bare = { ...track42, target: track(3), artworkUrl: null };
    configure({
      track: createFakeMediaAdapter({ items: [...withArt, bare] }),
      inbox: createFakeMediaAdapter(),
    });
    void TestBed.inject(MediaEditor).open(track(1), [
      track(1),
      track(2),
      track(3),
    ]);
    await settle();
    const artwork = () =>
      document.body.querySelector('app-media-editor-panel app-artwork');
    const src = () => artwork()?.querySelector('img')?.getAttribute('src');
    expect(artwork()?.classList).toContain('size-32');
    expect(src()).toBe('/art/1?size=256');
    await click('Next');
    expect(src()).toBe('/art/2?size=256');
    await click('Previous');
    expect(src()).toBe('/art/1?size=256');
    await click('Next');
    await click('Next');
    expect(artwork()?.classList).toContain('size-32');
    expect(artwork()?.querySelector('img')).toBeNull();
    expect(artwork()?.textContent?.trim()).toBe('♫');
  });

  const previewButton = () =>
    document.body.querySelector<HTMLButtonElement>(
      'app-media-editor-panel :is(button[aria-label="Play preview"], button[aria-label="Pause preview"])',
    );

  const pressPreview = async (name: string) => {
    expect(previewButton()?.getAttribute('aria-label')).toBe(name);
    previewButton()?.click();
    await settle();
  };

  it('S5.6.3: preview in editor', async () => {
    configure();
    const player = TestBed.inject(Player);
    const audio = document.createElement('audio');
    audio.play = () => Promise.resolve();
    audio.pause = () => undefined;
    player.attach(audio);
    const play = vi.spyOn(player, 'play');
    const toggle = vi.spyOn(player, 'toggle');

    void TestBed.inject(MediaEditor).open(track42.target);
    await settle();
    await pressPreview('Play preview');
    expect(play).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledWith([
      {
        key: 'track:42',
        title: 'So What',
        artist: 'Miles Davis',
        src: '/audio/track:42',
        artworkSrc: '/art/42.jpg',
      },
    ]);

    audio.dispatchEvent(new Event('play'));
    await settle();
    await pressPreview('Pause preview');
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('S5.6.3: no audio', async () => {
    const silent = { ...track42, target: track(1), audioUrl: null };
    const audible = { ...track42, target: track(2) };
    configure({
      track: createFakeMediaAdapter({ items: [silent, audible] }),
      inbox: createFakeMediaAdapter(),
    });
    void TestBed.inject(MediaEditor).open(track(1), [track(1), track(2)]);
    await settle();
    expect(h2()).toBe('So What');
    expect(previewButton()).toBeNull();
    await mod('ArrowDown');
    expect(previewButton()?.getAttribute('aria-label')).toBe('Play preview');
  });

  it('S2.9.3: drawer width', async () => {
    const width = window.innerWidth;
    const setWidth = (value: number) => {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value,
      });
      window.dispatchEvent(new Event('resize'));
    };
    try {
      setWidth(1024);
      configure();
      void TestBed.inject(MediaEditor).open(track42.target);
      await settle();
      const modal = document.body.querySelector('rnf-modal') as HTMLElement;
      expect(modal.classList).toContain('[--rnf-drawer-width:640px]');
      setWidth(390);
      await settle();
      expect(modal.classList).toContain('[--rnf-drawer-width:100vw]');
      expect(modal.classList).not.toContain('[--rnf-drawer-width:640px]');
    } finally {
      setWidth(width);
    }
  });

  it('S2.9.3: play icon', async () => {
    configure();
    const player = TestBed.inject(Player);
    const audio = document.createElement('audio');
    audio.play = () => Promise.resolve();
    audio.pause = () => undefined;
    player.attach(audio);
    void TestBed.inject(MediaEditor).open(track42.target);
    await settle();
    expect(previewButton()?.getAttribute('aria-label')).toBe('Play preview');
    expect(previewButton()?.querySelector('app-play-icon svg')).toBeTruthy();
    expect(previewButton()?.classList).toContain('pointer-coarse:size-11');
    expect(previewButton()?.textContent?.trim()).toBe('');

    await pressPreview('Play preview');
    audio.dispatchEvent(new Event('play'));
    await settle();
    expect(previewButton()?.getAttribute('aria-label')).toBe('Pause preview');
  });

  function fieldInput(label: string): HTMLInputElement {
    const field = Array.from(
      document.body.querySelectorAll('app-media-tags-form rnf-field'),
    ).find((f) => f.textContent?.includes(label));
    const input = field?.querySelector('input');
    expect(input, `input ${label}`).toBeTruthy();
    return input as HTMLInputElement;
  }

  /** The pill texts of the chips field with this label. */
  const chips = (label: string) =>
    Array.from(
      Array.from(
        document.body.querySelectorAll('app-media-tags-form rnf-field'),
      )
        .find((f) => f.querySelector('label')?.textContent?.trim() === label)
        ?.querySelectorAll('.rnf-chip-text') ?? [],
    ).map((c) => c.textContent?.trim());

  async function type(input: HTMLInputElement, value: string): Promise<void> {
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle();
  }

  const escape = async () => {
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await settle();
    await settle();
  };

  it('S4.1.3: generated form', async () => {
    configure();
    void TestBed.inject(MediaEditor).open(track42.target);
    await settle();
    const form = document.body.querySelector('app-media-tags-form');
    const fields = Array.from(form?.querySelectorAll('rnf-field') ?? []);
    expect(
      fields.map((f) => f.querySelector('label')?.textContent?.trim()),
    ).toEqual([
      'Title',
      'Main artists',
      'Featured artists',
      'Album',
      'Year',
      'Genres',
    ]);
    expect(fieldInput('Title').value).toBe('So What');
    expect(chips('Main artists')).toEqual(['Miles Davis']);
    expect(fieldInput('Album').value).toBe('Kind of Blue');
    expect(fieldInput('Year').value).toBe('1958');
    expect(chips('Genres')).toContain('Jazz');
  });

  it('S4.1.3: dirty guard', async () => {
    configure();
    void TestBed.inject(MediaEditor).open(track42.target);
    await settle();
    await type(fieldInput('Title'), 'So What (Live)');
    await escape();
    expect(text()).toContain('Discard changes?');
    await click('Keep editing');
    expect(panels().length).toBe(1);
    expect(fieldInput('Title').value).toBe('So What (Live)');
    await type(fieldInput('Title'), 'So What');
    await escape();
    expect(panels().length).toBe(0);
    expect(text()).not.toContain('Discard changes?');
  });

  it('S4.1.3: save via dry run', async () => {
    const fakeAdapters = adapters();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideCommandRegistry({}),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        provideMediaEditor(),
        { provide: MEDIA_ADAPTERS, useValue: fakeAdapters },
      ],
    });
    void TestBed.inject(MediaEditor).open(track42.target);
    await settle();
    await type(fieldInput('Title'), 'So What (Live)');
    await type(fieldInput('Year'), '1959');
    await click('Save');
    const saves = () =>
      fakeAdapters.track.calls.filter((c) => c.op === 'saveTags');
    const changes = { title: 'So What (Live)', year: 1959 };
    expect(saves()[0].args).toEqual([changes, true]);
    const dialog = document.body.querySelector('app-dry-run-dialog');
    const rows = Array.from(dialog?.querySelectorAll('tbody tr') ?? []).map(
      (r) =>
        Array.from(r.querySelectorAll('td')).map((c) => c.textContent?.trim()),
    );
    expect(rows).toEqual([
      ['Track 42', 'title', 'So What', 'So What (Live)'],
      ['Track 42', 'year', '1958', '1959'],
    ]);
    const apply = Array.from(dialog?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent?.trim() === 'Apply',
    );
    apply?.click();
    await settle();
    await settle();
    expect(saves()[1].args).toEqual([changes, false, 'plan-1']);
    expect(fieldInput('Title').value).toBe('So What (Live)');
    expect(fieldInput('Year').value).toBe('1959');
    const panel = TestBed.inject(Dialog).openDialogs[0]
      .componentInstance as MediaEditorPanel;
    expect(panel.dirty()).toBe(false);
    const save = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Save',
    );
    expect(save?.disabled).toBe(true);
  });

  it('S4.1.5: disabled with reason', async () => {
    configure(makeFakeAdapters());
    void TestBed.inject(MediaEditor).open(inboxItem.target);
    await settle();
    const replace = tabNamed('Replace');
    expect(replace.getAttribute('aria-disabled')).toBe('true');
    expect(replace.hasAttribute('disabled')).toBe(false);
    replace.focus();
    expect(document.activeElement).toBe(replace);
    const ids = (replace.getAttribute('aria-describedby') ?? '').split(' ');
    expect(
      ids.some(
        (id) =>
          document.getElementById(id)?.textContent ===
          'Replace works on library tracks only.',
      ),
    ).toBe(true);
    replace.click();
    await settle();
    expect(replace.getAttribute('aria-selected')).not.toBe('true');
    expect(tabNamed('Tags').getAttribute('aria-selected')).toBe('true');
    for (const label of ['Tags', 'Artwork', 'Trim', 'Checks']) {
      expect(tabNamed(label).getAttribute('aria-disabled')).not.toBe('true');
    }
    await click('Close');
    void TestBed.inject(MediaEditor).open(track42.target);
    await settle();
    expect(tabNamed('Replace').getAttribute('aria-disabled')).not.toBe('true');
    expect(tabNamed('Replace').hasAttribute('aria-describedby')).toBe(false);
  });

  it('S4.1.5: selected tab falls back', async () => {
    configure(makeFakeAdapters());
    void TestBed.inject(MediaEditor).open(track42.target, [
      track42.target,
      inboxItem.target,
    ]);
    await settle();
    tabNamed('Replace').click();
    await settle();
    expect(tabNamed('Replace').getAttribute('aria-selected')).toBe('true');
    await mod('ArrowDown');
    expect(h2()).toBe('x');
    expect(tabNamed('Tags').getAttribute('aria-selected')).toBe('true');
  });

  const applyInDialog = async () => {
    const apply = Array.from(
      document.body.querySelectorAll('app-dry-run-dialog button'),
    ).find((b) => b.textContent?.trim() === 'Apply') as HTMLElement;
    expect(apply, 'Apply button').toBeTruthy();
    apply.click();
    await settle();
    await settle();
  };
  const buttonNamed = (label: string) =>
    Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === label,
    ) as HTMLButtonElement;
  const expectReason = (label: string, reason: string) => {
    const b = buttonNamed(label);
    expect(b, `button ${label}`).toBeTruthy();
    expect(b.getAttribute('aria-disabled')).toBe('true');
    expect(b.hasAttribute('disabled')).toBe(false);
    b.focus();
    expect(document.activeElement).toBe(b);
    const ids = (b.getAttribute('aria-describedby') ?? '').split(' ');
    expect(
      ids.some((id) => document.getElementById(id)?.textContent === reason),
    ).toBe(true);
  };

  it('S4.1.4: clean once', async () => {
    const messy = {
      ...track42,
      tags: { ...track42.tags, title: 'So What ' },
    };
    const fakes = {
      track: createFakeMediaAdapter({ items: [messy] }),
      inbox: createFakeMediaAdapter(),
    };
    configure(fakes);
    void TestBed.inject(MediaEditor).open(track42.target);
    await settle();
    await click('Clean tags');
    const cleans = () => fakes.track.calls.filter((c) => c.op === 'cleanTags');
    expect(cleans().map((c) => c.args)).toEqual([[true]]);
    await applyInDialog();
    expect(cleans().map((c) => c.args)).toEqual([[true], [false, 'plan-1']]);
    expect(fieldInput('Title').value).toBe('So What');
    const root = join(process.cwd(), 'apps/web/src');
    const callers = files(root)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
      .filter((f) => /\.cleanTags\(/.test(readFileSync(f, 'utf8')))
      .map((f) =>
        f
          .slice(root.length + 1)
          .split('\\')
          .join('/'),
      );
    expect(callers).toEqual(['app/domain/media-editor/media-editor-panel.ts']);
  });

  it('S4.1.4: checks tab', async () => {
    const fakes = {
      track: createFakeMediaAdapter({
        items: [mismatched],
        pathTags: { title: 'So What (Path)' },
      }),
      inbox: createFakeMediaAdapter(),
    };
    configure(fakes);
    void TestBed.inject(MediaEditor).open(track42.target);
    await settle();
    tabNamed('Checks').click();
    await settle();
    expect(text()).toContain('Path disagrees with tags');
    await click('Update tags from path');
    await applyInDialog();
    const calls = fakes.track.calls.filter((c) => c.op === 'tagsFromPath');
    expect(calls.map((c) => c.args)).toEqual([[true], [false, 'plan-1']]);
    tabNamed('Tags').click();
    await settle();
    expect(fieldInput('Title').value).toBe('So What (Path)');
    await click('Close');
    void TestBed.inject(MediaEditor).open(inboxItem.target);
    await settle();
    tabNamed('Checks').click();
    await settle();
    expect(text()).toContain('No check issues');
    expect(buttonNamed('Update tags from path')).toBeUndefined();
  });

  it('S11.5.3: checks tab', async () => {
    const relocate = { run: vi.fn(async () => ({ jobId: 'j1' })) };
    TestBed.configureTestingModule({
      providers: [{ provide: Relocate, useValue: relocate }],
    });
    const fakes = {
      track: createFakeMediaAdapter({ items: [mismatched] }),
      inbox: createFakeMediaAdapter(),
    };
    configure(fakes);
    void TestBed.inject(MediaEditor).open(track42.target);
    await settle();
    tabNamed('Checks').click();
    await settle();
    const loads = () => fakes.track.calls.filter((c) => c.op === 'load').length;
    expect(loads()).toBe(1);
    await click('Relocate file');
    expect(relocate.run).toHaveBeenCalledWith([42]);
    expect(loads()).toBe(2);
    // The job's terminal frame invalidates the tracks, which reloads again.
    TestBed.inject(Invalidation).invalidate('tracks');
    await settle();
    expect(loads()).toBe(3);
  });

  it('S4.1.4: reason on disabled', async () => {
    const fakes = {
      track: createFakeMediaAdapter({
        items: [mismatched],
        capabilities: {
          clean: { available: false, reason: 'Clean needs a library track.' },
          tags: { available: false, reason: 'Tags are read-only here.' },
        },
      }),
      inbox: createFakeMediaAdapter(),
    };
    configure(fakes);
    void TestBed.inject(MediaEditor).open(track42.target);
    await settle();
    expectReason('Clean tags', 'Clean needs a library track.');
    await click('Clean tags');
    expect(fakes.track.calls.some((c) => c.op === 'cleanTags')).toBe(false);
    tabNamed('Checks').click();
    await settle();
    expectReason('Update tags from path', 'Tags are read-only here.');
    await click('Update tags from path');
    expect(fakes.track.calls.some((c) => c.op === 'tagsFromPath')).toBe(false);
    await click('Close');
    TestBed.resetTestingModule();
    configure();
    void TestBed.inject(MediaEditor).open(track42.target);
    await settle();
    await type(fieldInput('Title'), 'Edited');
    expectReason('Clean tags', 'Save or discard your edits first.');
  });

  it('S6.1.3: failure shown', async () => {
    const fakes = adapters();
    const real = fakes.track.saveTags;
    let fail = true;
    fakes.track.saveTags = ((t, c, dryRun, token) =>
      !dryRun && fail
        ? throwError(
            () =>
              new HttpErrorResponse({
                status: 500,
                headers: new HttpHeaders({
                  'Content-Type': 'application/problem+json',
                }),
                error: {
                  type: '/problems/write-failed',
                  title: 'Write failed',
                  detail: 'The file could not be written',
                  status: 500,
                },
              }),
          )
        : real(
            t,
            c,
            dryRun as false,
            token as string,
          )) as MediaAdapter['saveTags'];
    configure(fakes);
    void TestBed.inject(MediaEditor).open(track42.target);
    await settle();
    await type(fieldInput('Title'), 'Edited');
    await click('Save');
    await applyInDialog();
    const message = () =>
      document.body.querySelector('[data-testid=editor-error]');
    expect(message()?.textContent?.trim()).toBe(
      'The file could not be written',
    );
    expect(text()).toContain('Could not save');
    expect(fieldInput('Title').value).toBe('Edited');
    expect(buttonNamed('Save').disabled).toBe(false);
    fail = false;
    await click('Save');
    await applyInDialog();
    expect(message()).toBeNull();
  });
  it('S5.1.4: save refresh', async () => {
    const fakes = adapters();
    const real = fakes.track.saveTags;
    let asJob = false;
    fakes.track.saveTags = ((t, c, dryRun, token) =>
      !dryRun && asJob
        ? of({ jobId: 'job-1' })
        : real(
            t,
            c,
            dryRun as false,
            token as string,
          )) as MediaAdapter['saveTags'];
    TestBed.configureTestingModule({
      providers: [
        { provide: LiveState, useValue: { lastFrames: signal(new Map()) } },
      ],
    });
    configure(fakes);
    const invalidation = TestBed.inject(Invalidation);
    const versions = () =>
      ['tracks', 'albums', 'facets', 'audit', 'inbox'].map((key) =>
        invalidation.version(key),
      );
    void TestBed.inject(MediaEditor).open(track42.target);
    await settle();

    await type(fieldInput('Title'), 'Edited');
    await click('Save');
    await click('Cancel');
    expect(versions()).toEqual([0, 0, 0, 0, 0]);

    await click('Save');
    await applyInDialog();
    expect(versions()).toEqual([1, 1, 1, 1, 0]);

    asJob = true;
    await type(fieldInput('Title'), 'Edited again');
    await click('Save');
    await applyInDialog();
    expect(document.body.querySelector('app-job-dialog')).toBeTruthy();
    expect(versions()).toEqual([1, 1, 1, 1, 0]);
  });

  const element = <T extends Element>(selector: string): T => {
    const found = document.body.querySelector<T>(selector);
    expect(found, selector).toBeTruthy();
    return found as T;
  };
  /** A button inside one of the tab forms; their names repeat the tabs'. */
  const formButton = (form: 'trim' | 'replace', label: string) =>
    Array.from(
      document.body.querySelectorAll<HTMLButtonElement>(
        `app-media-${form}-form button`,
      ),
    ).find((b) => b.textContent?.trim() === label);
  const press = async (form: 'trim' | 'replace', label: string) => {
    const button = formButton(form, label);
    expect(button, `button ${label}`).toBeTruthy();
    button?.click();
    await settle();
  };
  const openTab = async (label: string, adapterSet = adapters()) => {
    configure(adapterSet);
    void TestBed.inject(MediaEditor).open(track42.target);
    await settle();
    tabNamed(label).click();
    await settle();
  };
  const setTime = async (label: 'Start' | 'End', value: string) => {
    const input = element<HTMLInputElement>(
      `app-media-trim-form input[aria-label="${label}"]`,
    );
    input.value = value;
    input.dispatchEvent(new Event('blur'));
    await settle();
  };
  const sourceInput = () =>
    element<HTMLInputElement>('app-media-replace-form input');
  const replaceText = () => element('app-media-replace-form').textContent ?? '';
  const calls = (
    fakes: ReturnType<typeof adapters>,
    op: 'trim' | 'replace' | 'probe',
  ) => fakes.track.calls.filter((c) => c.op === op).map((c) => c.args);

  it('S4.1.6: trim range', async () => {
    const fakes = adapters();
    await openTab('Trim', fakes);
    expect(formButton('trim', 'Trim')?.disabled).toBe(true);
    await setTime('Start', '10');
    await setTime('End', '3:00');
    await press('trim', 'Trim');
    expect(calls(fakes, 'trim')).toEqual([
      [{ startMs: 10000, endMs: 180000 }, true],
    ]);
  });

  it('S4.1.6: trim and replace submit jobs', async () => {
    const fakes = adapters();
    const lastFrames = signal<ReadonlyMap<string, JobFrame>>(new Map());
    TestBed.configureTestingModule({
      providers: [{ provide: LiveState, useValue: { lastFrames } }],
    });
    await openTab('Trim', fakes);
    const job = () => document.body.querySelector('app-job-progress');
    const closeJob = async () => {
      const close = Array.from(
        element('app-job-dialog').querySelectorAll('button'),
      ).find((b) => b.textContent?.trim() === 'Close');
      close?.click();
      await settle();
    };
    const range = { startMs: 10000, endMs: 225000 };
    await setTime('Start', '10');
    await press('trim', 'Trim');
    await applyInDialog();
    expect(calls(fakes, 'trim')).toEqual([
      [range, true],
      [range, false, 'plan-1'],
    ]);
    expect(job()).toBeTruthy();
    await closeJob();
    expect(job()).toBeNull();

    tabNamed('Replace').click();
    await settle();
    await type(sourceInput(), '/in/x.flac');
    await press('replace', 'Check quality');
    await press('replace', 'Replace');
    await applyInDialog();
    const source = { path: '/in/x.flac' };
    expect(calls(fakes, 'replace')).toEqual([
      [source, true],
      [source, false, 'plan-2'],
    ]);
    expect(job()).toBeTruthy();
  });

  it('S4.1.6: replace quality', async () => {
    const fakes = adapters();
    await openTab('Replace', fakes);
    await type(sourceInput(), '  /in/x.flac ');
    expect(formButton('replace', 'Replace')).toBeUndefined();
    await press('replace', 'Check quality');
    expect(calls(fakes, 'probe')).toEqual([[{ path: '/in/x.flac' }]]);
    const rows = Array.from(
      document.body.querySelectorAll('app-media-replace-form tr'),
    ).map((r) =>
      Array.from(r.querySelectorAll('th, td')).map((c) =>
        c.textContent?.trim(),
      ),
    );
    expect(rows).toEqual([
      ['', 'Current', 'Candidate'],
      ['Format', 'FLAC', 'FLAC'],
      ['Bit rate', '—', '900 kbps'],
      ['Sample rate', '44.1 kHz', '96 kHz'],
    ]);
    expect(formButton('replace', 'Replace')).toBeTruthy();
    await type(sourceInput(), 'HTTPS://host/x');
    expect(element('app-media-replace-form').querySelector('table')).toBeNull();
    expect(formButton('replace', 'Replace')).toBeUndefined();
    sourceInput().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    await settle();
    expect(calls(fakes, 'probe')[1]).toEqual([{ url: 'HTTPS://host/x' }]);
  });

  it('S4.1.6: probe failure', async () => {
    const probe = throwError(() => new Error('No such file'));
    await openTab('Replace', {
      track: createFakeMediaAdapter({ items, probe }),
      inbox: createFakeMediaAdapter({ items }),
    });
    await type(sourceInput(), '/in/x.flac');
    await press('replace', 'Check quality');
    expect(replaceText()).toContain('Could not check the source');
    expect(formButton('replace', 'Replace')).toBeUndefined();
  });

  it('S4.1.6: stale probe', async () => {
    const probe = new Subject<MediaQuality>();
    await openTab('Replace', {
      track: createFakeMediaAdapter({ items, probe }),
      inbox: createFakeMediaAdapter({ items }),
    });
    await type(sourceInput(), '/in/x.flac');
    await press('replace', 'Check quality');
    expect(
      element('app-media-replace-form [role="status"]').textContent?.trim(),
    ).toBe('Checking…');
    await type(sourceInput(), '/in/y.flac');
    probe.next({ format: 'FLAC', bitrateKbps: 900, sampleRateHz: 96000 });
    await settle();
    expect(element('app-media-replace-form').querySelector('table')).toBeNull();
    expect(replaceText()).not.toContain('Checking');
    expect(formButton('replace', 'Replace')).toBeUndefined();
  });

  it('S4.1.6: unknown length', async () => {
    await openTab('Trim', {
      track: createFakeMediaAdapter({
        items: [{ ...track42, duration: null }],
      }),
      inbox: createFakeMediaAdapter(),
    });
    const form = element('app-media-trim-form');
    expect(form.textContent).toContain('The length of this file is unknown');
    expect(form.querySelector('[role="slider"]')).toBeNull();
    expect(form.querySelector('input, button')).toBeNull();
  });

  it('S4.1.6: dirty', async () => {
    await openTab('Trim');
    await setTime('Start', '10');
    tabNamed('Replace').click();
    await settle();
    await type(sourceInput(), '/in/x.flac');
    await press('replace', 'Check quality');
    expect(formButton('trim', 'Trim')?.disabled).toBe(false);
    expect(formButton('replace', 'Replace')?.disabled).toBe(false);
    tabNamed('Tags').click();
    await settle();
    await type(fieldInput('Title'), 'Edited');
    expect(formButton('trim', 'Trim')?.disabled).toBe(true);
    expect(formButton('replace', 'Replace')?.disabled).toBe(true);
    for (const form of ['trim', 'replace']) {
      expect(
        element(`app-media-${form}-form`).closest('.rnf-tab-panel')
          ?.textContent,
      ).toContain('Save or discard your edits first.');
    }
  });

  it('S10.1.2: short', async () => {
    await openTab('Trim');
    const form = () => element('app-media-trim-form').textContent ?? '';
    await setTime('Start', '10');
    await setTime('End', '12');
    expect(form()).toContain('Keeping 0:02.00');
    expect(form()).toContain('At least 5 seconds must remain');
    expect(formButton('trim', 'Trim')?.disabled).toBe(true);
  });

  it('S10.1.2: reload', async () => {
    const fakes = adapters();
    const lastFrames = signal<ReadonlyMap<string, JobFrame>>(new Map());
    TestBed.configureTestingModule({
      providers: [{ provide: LiveState, useValue: { lastFrames } }],
    });
    await openTab('Trim', fakes);
    const loads = () => fakes.track.calls.filter((c) => c.op === 'load').length;
    const invalidate = async () => {
      TestBed.inject(Invalidation).invalidate('tracks');
      await settle();
    };
    const opened = loads();
    await invalidate();
    expect(loads()).toBe(opened);

    await setTime('Start', '10');
    await press('trim', 'Trim');
    await applyInDialog();
    expect(loads()).toBe(opened);
    await invalidate();
    expect(loads()).toBe(opened + 1);
  });

  const forceBox = () =>
    element<HTMLInputElement>('app-media-replace-form input[type="checkbox"]');

  it('S10.2.2: force', async () => {
    const fakes = adapters();
    vi.spyOn(fakes.track, 'replace').mockImplementation(((
      target: MediaTarget,
      source: unknown,
      dryRun: boolean,
    ) => {
      fakes.track.calls.push({
        op: 'replace',
        target,
        args: [source, dryRun],
      });
      return of({
        items: [],
        refusals: [{ target, code: 'duration', message: 'Duration differs' }],
        token: 'plan',
      });
    }) as never);
    await openTab('Replace', fakes);
    await type(sourceInput(), '/in/x.flac');
    await press('replace', 'Check quality');
    expect(forceBox().closest('[title]')?.getAttribute('title')).toBe(
      'Allows a duration mismatch or lower-quality replacement',
    );
    expect(replaceText()).toContain('Allow mismatch / downgrade');
    forceBox().click();
    await settle();
    await press('replace', 'Replace');
    expect(calls(fakes, 'replace')).toEqual([
      [{ path: '/in/x.flac', force: true }, true],
    ]);
    expect(text()).toContain('Duration differs');
    expect(
      Array.from(
        document.body.querySelectorAll('app-dry-run-dialog button'),
      ).map((b) => b.textContent?.trim()),
    ).not.toContain('Apply');
  });

  it('S10.2.2: url note', async () => {
    await openTab('Replace');
    const note = 'A URL is downloaded and checked when you replace.';
    await type(sourceInput(), '/in/x.flac');
    await press('replace', 'Check quality');
    expect(replaceText()).not.toContain(note);
    await type(sourceInput(), 'https://host/x');
    await press('replace', 'Check quality');
    expect(replaceText()).toContain(note);
  });

  it('S10.2.2: moved', async () => {
    const fakes = adapters();
    const load = fakes.inbox.load.bind(fakes.inbox);
    let loads = 0;
    vi.spyOn(fakes.inbox, 'load').mockImplementation((target) =>
      ++loads === 1 ? load(target) : throwError(() => new Error('gone')),
    );
    const lastFrames = signal<ReadonlyMap<string, JobFrame>>(new Map());
    TestBed.configureTestingModule({
      providers: [{ provide: LiveState, useValue: { lastFrames } }],
    });
    configure(fakes);
    void TestBed.inject(MediaEditor).open(inboxItem.target);
    await settle();
    tabNamed('Replace').click();
    await settle();
    await type(sourceInput(), '/in/x.flac');
    await press('replace', 'Check quality');
    await press('replace', 'Replace');
    await applyInDialog();
    expect(panels().length).toBe(1);
    TestBed.inject(Invalidation).invalidate('inbox');
    await settle();
    await settle();
    expect(panels().length).toBe(0);
  });

  const featuring = {
    ...track42,
    tags: { ...track42.tags, artist: 'A feat. B' },
  };

  async function openFeaturing() {
    const fakes = {
      track: createFakeMediaAdapter({ items: [featuring] }),
      inbox: createFakeMediaAdapter(),
    };
    configure(fakes);
    void TestBed.inject(MediaEditor).open(track42.target);
    await settle();
    return fakes;
  }

  async function addFeatured(name: string): Promise<void> {
    const input = fieldInput('Featured artists');
    await type(input, name);
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    await settle();
  }

  it('S6.5.1: control', async () => {
    const fakes = await openFeaturing();
    expect(chips('Main artists')).toEqual(['A']);
    expect(chips('Featured artists')).toEqual(['B']);
    await addFeatured('C');
    expect(chips('Featured artists')).toEqual(['B', 'C']);
    await click('Save');
    const saves = fakes.track.calls.filter((c) => c.op === 'saveTags');
    expect(saves[0].args).toEqual([{ artist: 'A Feat. B, C' }, true]);
  });

  it('S6.5.1: unchanged', async () => {
    await openFeaturing();
    const save = () =>
      Array.from(document.body.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Save',
      ) as HTMLButtonElement;
    await addFeatured('C');
    expect(save().disabled).toBe(false);
    const remove = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('.rnf-chip-remove'),
    ).find(
      (b) =>
        document
          .getElementById(b.getAttribute('aria-describedby') ?? '')
          ?.textContent?.trim() === 'C',
    );
    expect(remove, 'remove C').toBeTruthy();
    remove?.click();
    await settle();
    expect(chips('Featured artists')).toEqual(['B']);
    expect(save().disabled).toBe(true);
  });

  it('S6.5.2: facet suggestions', async () => {
    const item: MediaItem = {
      ...track42,
      tags: { genres: [], moods: [] },
      fields: [
        { key: 'genres', label: 'Genres', kind: 'list', facet: 'genres' },
        { key: 'moods', label: 'Moods', kind: 'list' },
      ],
    };
    configure({
      track: createFakeMediaAdapter({ items: [item] }),
      inbox: createFakeMediaAdapter(),
    });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    const http = TestBed.inject(HttpTestingController);
    void TestBed.inject(MediaEditor).open(track42.target);
    await settle();
    vi.useFakeTimers();
    try {
      const suggest = async (label: string) => {
        const input = fieldInput(label);
        input.dispatchEvent(new Event('focusin', { bubbles: true }));
        input.value = 'ja';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await vi.advanceTimersByTimeAsync(200);
      };
      await suggest('Genres');
      const made = http.match((r) => r.url.startsWith('/v1/facets/'));
      expect(made).toHaveLength(1);
      const url = new URL(made[0].request.urlWithParams, 'http://x');
      expect(url.pathname).toBe('/v1/facets/genres');
      expect(url.searchParams.get('prefix')).toBe('ja');
      made[0].flush({
        field: 'genres',
        values: [
          { value: 'Jazz', count: 2 },
          { value: 'Jazz Funk', count: 1 },
        ],
        truncated: false,
      });
      await vi.advanceTimersByTimeAsync(0);
      TestBed.tick();
      expect(
        Array.from(document.body.querySelectorAll('[role="option"]')).map((o) =>
          o.textContent?.replace('+', '').trim(),
        ),
      ).toEqual(['Jazz', 'Jazz Funk']);
      await suggest('Moods');
      http.expectNone(() => true);
    } finally {
      vi.useRealTimers();
    }
  });

  const missing = (field?: string) => ({
    code: MISSING_TAG,
    message: 'A tag is missing',
    field,
  });
  const incomplete: MediaItem = {
    ...track42,
    tags: { ...track42.tags, year: null, genres: [] },
    check: {
      status: 'warning',
      issues: [missing('genres'), missing('year')],
    },
  };
  const formLabels = (selector = 'app-media-tags-form') =>
    Array.from(
      document.body.querySelectorAll(`${selector} rnf-field label`),
    ).map((l) => l.textContent?.trim());
  const group = () =>
    document.body.querySelector('app-media-tags-form [role="group"]');
  const groupLabels = () => formLabels('app-media-tags-form [role="group"]');
  const PLAIN = [
    'Title',
    'Main artists',
    'Featured artists',
    'Album',
    'Year',
    'Genres',
  ];

  async function openItems(list: MediaItem[]) {
    const fakes = {
      track: createFakeMediaAdapter({ items: list }),
      inbox: createFakeMediaAdapter(),
    };
    configure(fakes);
    void TestBed.inject(MediaEditor).open(
      list[0].target,
      list.map((i) => i.target),
    );
    await settle();
    return fakes;
  }

  it('S4.1.8: missing first', async () => {
    await openItems([incomplete]);
    const heading = group()?.querySelector('h3');
    expect(heading?.textContent?.trim()).toBe('Missing');
    expect(group()?.getAttribute('aria-labelledby')).toBe(heading?.id);
    expect(groupLabels()).toEqual(['Year', 'Genres']);
    expect(formLabels()).toEqual([
      'Year',
      'Genres',
      'Title',
      'Main artists',
      'Featured artists',
      'Album',
    ]);
  });

  it('S4.1.8: group is stable', async () => {
    const fakes = {
      track: createFakeMediaAdapter({ items: [incomplete] }),
      inbox: createFakeMediaAdapter(),
    };
    const load = fakes.track.load;
    fakes.track.load = (t) =>
      load(t).pipe(
        map((item) =>
          fakes.track.calls.some((c) => c.args[1] === false)
            ? {
                ...item,
                check: { ...item.check, issues: [missing('genres')] },
              }
            : item,
        ),
      );
    configure(fakes);
    void TestBed.inject(MediaEditor).open(track42.target);
    await settle();
    await type(fieldInput('Year'), '1959');
    expect(groupLabels()).toEqual(['Year', 'Genres']);
    await click('Save');
    await applyInDialog();
    expect(groupLabels()).toEqual(['Genres']);
    expect(formLabels()).toEqual(['Genres', ...PLAIN.slice(0, -1)]);
  });

  it('S4.1.8: nothing missing', async () => {
    const checks: MediaItem['check'][] = [
      { status: 'ok', issues: [] },
      { status: 'unchecked', issues: [] },
      { status: 'warning', issues: [missing()] },
    ];
    const list = checks.map((check, i) => ({
      ...track42,
      target: track(i + 1),
      check,
    }));
    await openItems(list);
    for (const [i] of list.entries()) {
      if (i > 0) await click('Next');
      expect(group()).toBeNull();
      expect(formLabels()).toEqual(PLAIN);
    }
  });

  const pair: MediaItem[] = [
    track42,
    { ...track42, target: track(1), title: 'One' },
  ];

  it('S4.1.8: save and next', async () => {
    const fakes = await openItems(pair);
    await type(fieldInput('Title'), 'Edited');
    await click('Save and next');
    expect(document.body.querySelector('app-dry-run-dialog')).toBeTruthy();
    expect(h2()).toBe('So What');
    await applyInDialog();
    const saves = fakes.track.calls.filter((c) => c.op === 'saveTags');
    expect(saves[1].args).toEqual([{ title: 'Edited' }, false, 'plan-1']);
    expect(h2()).toBe('One');
    const loads = fakes.track.calls
      .filter((c) => c.op === 'load')
      .map((c) => c.target);
    expect(loads).toEqual([track42.target, track(1)]);
    expect(document.activeElement).toBe(fieldInput('Title'));
    expectReason('Save and next', 'This is the last item');
  });

  it('S4.9.3: save and next', async () => {
    await openItems(pair);
    await type(fieldInput('Title'), 'Edited');
    await click('Save and next');
    await applyInDialog();
    expect(TestBed.inject(MediaEditor).current()).toEqual(track(1));
  });

  it('S4.1.8: save and next (stays)', async () => {
    const fakes = {
      track: createFakeMediaAdapter({ items: pair }),
      inbox: createFakeMediaAdapter(),
    };
    const real = fakes.track.saveTags;
    let mode: 'ok' | 'refused' | 'preview fails' | 'apply fails' = 'ok';
    fakes.track.saveTags = ((t, c, dryRun, token) => {
      if (dryRun && mode === 'refused') {
        return of({
          items: [],
          refusals: [{ target: t, code: 'locked', message: 'Locked' }],
          token: 'none',
        });
      }
      if (
        (dryRun && mode === 'preview fails') ||
        (!dryRun && mode === 'apply fails')
      ) {
        return throwError(() => new Error(mode));
      }
      return real(t, c, dryRun as false, token as string);
    }) as MediaAdapter['saveTags'];
    configure(fakes);
    void TestBed.inject(MediaEditor).open(track42.target, [
      track42.target,
      track(1),
    ]);
    await settle();
    await type(fieldInput('Title'), 'Edited');
    const stays = () => {
      expect(h2()).toBe('So What');
      expect(fieldInput('Title').value).toBe('Edited');
    };

    await click('Save and next');
    await click('Cancel');
    stays();

    mode = 'refused';
    await click('Save and next');
    expect(text()).toContain('Locked');
    const closePreview = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>(
        'app-dry-run-dialog button',
      ),
    ).find((b) => b.textContent?.trim() === 'Close');
    closePreview?.click();
    await settle();
    stays();

    mode = 'preview fails';
    await click('Save and next');
    expect(text()).toContain('Could not save');
    stays();

    mode = 'apply fails';
    await click('Save and next');
    await applyInDialog();
    expect(text()).toContain('Could not save');
    stays();
  });

  it('S4.1.8: save and next (no list)', async () => {
    configure();
    void TestBed.inject(MediaEditor).open(track42.target);
    await settle();
    expect(buttonNamed('Save and next')).toBeUndefined();
  });

  it('S9.1.2: details', async () => {
    const downloaded = (
      id: number,
      origin?: MediaItem['origin'],
    ): MediaItem => ({ ...track42, target: track(id), origin });
    const value = createFakeMediaAdapter({
      items: [
        downloaded(1, { source: 'https://example.com/v', jobId: 'j1' }),
        downloaded(2, { source: 'yt:abc', jobId: null }),
        downloaded(3),
      ],
    });
    configure({ track: value, inbox: value });
    void TestBed.inject(MediaEditor).open(track(1), [
      track(1),
      track(2),
      track(3),
    ]);
    await settle();
    const panel = () =>
      document.body.querySelector<HTMLElement>('app-media-editor-panel')!;
    const lines = () =>
      Array.from(panel().querySelectorAll('p'))
        .map((p) => p.textContent?.replace(/\s+/g, ' ').trim())
        .filter((line) => /^(Source|Job):/.test(line ?? ''));
    const link = () => panel().querySelector('p a');

    expect(lines()).toEqual(['Source: https://example.com/v', 'Job: j1']);
    expect(link()?.getAttribute('href')).toBe('https://example.com/v');
    expect(link()?.getAttribute('target')).toBe('_blank');
    expect(link()?.getAttribute('rel')).toBe('noopener noreferrer');
    await click('Next');
    expect(lines()).toEqual(['Source: yt:abc']);
    expect(link()).toBeNull();
    await click('Next');
    expect(lines()).toEqual([]);
  });
});
