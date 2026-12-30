import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  provideCommandRegistry,
  provideRnForgeCoreConfig,
} from '@rn-forge/ng/core';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import type { InboxFileOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import { LiveState } from '../../core/live/live-state';
import { inboxEditorProviders } from '../../domain/media-editor/inbox-editor-providers';
import { InboxPage } from './inbox-page';

const file = (
  path: string,
  extra: Partial<InboxFileOut> = {},
): InboxFileOut => ({
  path,
  name: path.slice(path.lastIndexOf('/') + 1),
  filesize: 1,
  mtime: 1,
  check: { state: 'ready', missing: [], leftovers: [] },
  ...extra,
});

const page = (items: InboxFileOut[]) => ({
  items,
  nextPageToken: null,
  totalSize: items.length,
  states: {},
  missing: {},
});

const isList = (r: { method: string; url: string }) =>
  r.method === 'GET' && /\/v1\/inbox(\?|$)/.test(r.url);
const isProbe = (r: { url: string }) => r.url.includes('/v1/inbox/probe');

describe('inbox edit', () => {
  let http: HttpTestingController;
  const width = window.innerWidth;

  const setWidth = (value: number) => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value,
    });
    window.dispatchEvent(new Event('resize'));
  };

  beforeAll(() => {
    HTMLElement.prototype.scrollTo ??= () => undefined;
  });

  beforeEach(async () => {
    localStorage.clear();
    setWidth(1280);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'inbox',
            component: InboxPage,
            providers: inboxEditorProviders(),
          },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideCommandRegistry({}),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        provideRnForgeCoreConfig({ appName: 'apollo' }),
        {
          provide: LiveState,
          useValue: { status: signal(null), lastFrames: signal(new Map()) },
        },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => setWidth(width));

  const settle = async (fixture: ComponentFixture<unknown>) => {
    for (let i = 0; i < 4; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
    await new Promise((r) => setTimeout(r));
    fixture.detectChanges();
  };

  const open = async (items: InboxFileOut[]) => {
    const harness = await RouterTestingHarness.create();
    const el = harness.fixture.nativeElement as HTMLElement;
    el.style.cssText = 'height: 400px; display: block';
    await harness.navigateByUrl('/inbox', InboxPage);
    await settle(harness.fixture);
    const req = http.expectOne(isList);
    req.flush(page(items));
    await settle(harness.fixture);
    const grid = await TestbedHarnessEnvironment.harnessForFixture(
      harness.fixture,
      GridHarness,
    );
    return { harness, el, grid };
  };

  const descriptor = (name: string, label: string, order: number) => ({
    name,
    label,
    kind: 'text',
    group: 'identity',
    order,
  });

  /** Answers every probe asked for, with the file the path names. */
  const answer = async (
    harness: RouterTestingHarness,
    files: InboxFileOut[],
  ) => {
    await new Promise((r) => setTimeout(r, 200));
    await settle(harness.fixture);
    for (const req of http.match(isProbe)) {
      const path = new URL(
        req.request.urlWithParams,
        'http://x',
      ).searchParams.get('path');
      req.flush(files.find((f) => f.path === path)!);
    }
    for (const req of http.match((r) => r.url.includes('/v1/fields'))) {
      req.flush({
        items: [
          descriptor('title', 'Title', 1),
          descriptor('language', 'Language', 2),
        ],
      });
    }
    await settle(harness.fixture);
  };

  const drawer = () =>
    document.body.querySelector<HTMLElement>('app-media-editor-panel')!;

  const field = (label: string) =>
    Array.from(drawer().querySelectorAll('rnf-field'))
      .find((f) => f.querySelector('label')?.textContent?.trim() === label)!
      .querySelector('input')!;

  const click = async (
    harness: RouterTestingHarness,
    root: string,
    label: string,
  ) => {
    Array.from(
      document.body.querySelectorAll<HTMLButtonElement>(`${root} button`),
    )
      .find((b) => b.textContent?.trim() === label)!
      .click();
    await settle(harness.fixture);
  };

  const type = async (
    harness: RouterTestingHarness,
    input: HTMLInputElement,
    value: string,
  ) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle(harness.fixture);
  };

  /** Previews and applies the drawer's edit of one file. */
  const save = async (
    harness: RouterTestingHarness,
    button: string,
    path: string,
    changes: Record<string, string>,
  ) => {
    await click(harness, 'app-media-editor-panel', button);
    const dry = http.expectOne('/v1/inbox/edit');
    expect(dry.request.body).toEqual({ path, changes, dryRun: true });
    dry.flush({
      affected: 1,
      truncated: false,
      planToken: 'tok',
      refusals: [],
      items: [{ target: `inbox:${path}`, path, before: {}, after: changes }],
    });
    await settle(harness.fixture);
    await click(harness, 'app-dry-run-dialog', 'Apply');
    const apply = http.expectOne('/v1/inbox/edit');
    expect(apply.request.body).toEqual({
      path,
      changes,
      dryRun: false,
      planToken: 'tok',
    });
    apply.flush({ batchId: 'b1' });
    await settle(harness.fixture);
  };

  const openDrawer = async (items: InboxFileOut[]) => {
    const view = await open(items);
    await (await view.grid.getRows())[0].clickCell(1);
    await settle(view.harness.fixture);
    await answer(view.harness, items);
    await (await view.grid.getRows())[0].doubleClickCell(1);
    await settle(view.harness.fixture);
    await answer(view.harness, items);
    return view;
  };

  it('S8.2.3: save', async () => {
    const before = file('a/b.mp3', { title: 'Hua' });
    const after = { ...before, title: 'Uno' };
    const { harness, el, grid } = await openDrawer([before]);
    await type(harness, field('Title'), 'Uno');
    await save(harness, 'Save', 'a/b.mp3', { title: 'Uno' });
    http.expectOne(isList).flush(page([after]));
    await settle(harness.fixture);
    await answer(harness, [after]);
    const [row] = await grid.getRows();
    expect((await row.getCellTexts())[1]).toContain('Uno');
    expect(el.querySelector('app-details-panel h2')?.textContent?.trim()).toBe(
      'Uno',
    );
  });

  it('S8.2.3: save and next', async () => {
    const lacking = (path: string, title: string) =>
      file(path, {
        title,
        check: { state: 'needs-tags', missing: ['language'], leftovers: [] },
      });
    const items = [lacking('a.mp3', 'One'), lacking('b.mp3', 'Two')];
    const { harness } = await openDrawer(items);
    await type(harness, field('Language'), 'eng');
    await save(harness, 'Save and next', 'a.mp3', { language: 'eng' });
    for (const req of http.match(isList)) req.flush(page(items));
    await settle(harness.fixture);
    await answer(harness, items);
    expect(drawer().querySelector('h2')?.textContent?.trim()).toBe('Two');
    const language = field('Language');
    expect(document.activeElement).toBe(language);
    expect(
      language
        .closest('[role=group]')
        ?.querySelector('h3')
        ?.textContent?.trim(),
    ).toBe('Missing');
  });
});
