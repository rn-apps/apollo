import { Dialog } from '@angular/cdk/dialog';
import { ApplicationRef, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideCommandRegistry } from '@rn-forge/ng/core';
import { MEDIA_ADAPTERS, MediaItem, MediaTarget } from '../media/media';
import {
  createFakeMediaAdapter,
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
const adapters = () => ({
  track: createFakeMediaAdapter({ items }),
  inbox: createFakeMediaAdapter({ items }),
});

describe('MediaEditor', () => {
  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
  });

  function configure(): void {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideCommandRegistry({}),
        provideMediaEditor(),
        { provide: MEDIA_ADAPTERS, useValue: adapters() },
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

  it('S4.1.2: header', async () => {
    configure();
    const editor = TestBed.inject(MediaEditor);
    void editor.open(track42.target);
    await settle();
    const root = document.body.querySelector('app-media-editor-panel');
    expect(root?.querySelector('img')?.getAttribute('src')).toBe('/art/42.jpg');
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
});
