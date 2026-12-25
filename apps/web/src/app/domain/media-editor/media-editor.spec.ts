import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Dialog } from '@angular/cdk/dialog';
import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { ApplicationRef, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideCommandRegistry } from '@rn-forge/ng/core';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { throwError } from 'rxjs';
import {
  MEDIA_ADAPTERS,
  MediaAdapter,
  MediaItem,
  MediaTarget,
  PATH_MISMATCH,
} from '../media/media';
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

  function fieldInput(label: string): HTMLInputElement {
    const field = Array.from(
      document.body.querySelectorAll('app-media-tags-form rnf-field'),
    ).find((f) => f.textContent?.includes(label));
    const input = field?.querySelector('input');
    expect(input, `input ${label}`).toBeTruthy();
    return input as HTMLInputElement;
  }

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
    ).toEqual(['Title', 'Artist', 'Album', 'Year', 'Genres']);
    expect(fieldInput('Title').value).toBe('So What');
    expect(fieldInput('Artist').value).toBe('Miles Davis');
    expect(fieldInput('Album').value).toBe('Kind of Blue');
    expect(fieldInput('Year').value).toBe('1958');
    expect(fields[4].querySelector('rnf-chips-input')?.textContent).toContain(
      'Jazz',
    );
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
});
