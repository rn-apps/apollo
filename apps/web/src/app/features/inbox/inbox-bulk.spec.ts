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
import { provideRnfToasts, RnfToasts } from '@rn-forge/ng-tailwind';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import type { InboxFileOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import { LiveState } from '../../core/live/live-state';
import { UNDO_ADAPTER } from '../../domain/dry-run/dry-run-flow';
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

describe('inbox bulk edit', () => {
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
        { provide: UNDO_ADAPTER, useValue: {} },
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

  const click = async (
    harness: RouterTestingHarness,
    root: ParentNode,
    label: string,
  ) => {
    Array.from(root.querySelectorAll('button'))
      .find((b) => b.textContent?.trim() === label)!
      .click();
    await settle(harness.fixture);
  };

  const inBody = (selector: string) =>
    document.body.querySelector<HTMLElement>(selector)!;

  it('S8.2.4: edit N', async () => {
    const items = [file('a.mp3'), file('b.mp3')];
    const paths = items.map((f) => f.path);
    const { harness, el, grid } = await open(items);
    for (const row of await grid.getRows()) await row.toggleCheckbox();
    await settle(harness.fixture);

    await click(harness, el, 'Edit 2');
    const common = http.expectOne('/v1/inbox/common-tags');
    expect(common.request.body).toEqual({ paths });
    for (const req of http.match((r) => r.url.includes('/v1/fields'))) {
      req.flush({
        items: [
          {
            name: 'language',
            label: 'Language',
            kind: 'text',
            group: 'identity',
            order: 1,
          },
        ],
      });
    }
    common.flush({
      scopeCount: 2,
      fields: {
        language: {
          value: null,
          uniform: false,
          distinctCount: 0,
          presentCount: 0,
        },
      },
      missing: { language: 2 },
    });
    await settle(harness.fixture);

    const input = inBody('app-bulk-edit-panel rnf-field input');
    (input as HTMLInputElement).value = 'eng';
    input.dispatchEvent(new Event('input'));
    await settle(harness.fixture);
    await click(harness, inBody('app-bulk-edit-panel'), 'Save');

    const operations = [{ op: 'set', field: 'language', value: 'eng' }];
    const dry = http.expectOne('/v1/inbox/bulk-edit');
    expect(dry.request.body).toEqual({ paths, operations, dryRun: true });
    dry.flush({
      affected: 2,
      truncated: false,
      planToken: 'tok',
      refusals: [],
      items: paths.map((path) => ({
        target: `inbox:${path}`,
        path,
        before: { language: null },
        after: { language: 'eng' },
      })),
    });
    await settle(harness.fixture);
    await click(harness, inBody('app-dry-run-dialog'), 'Apply');
    const apply = http.expectOne('/v1/inbox/bulk-edit');
    expect(apply.request.body).toEqual({
      paths,
      operations,
      dryRun: false,
      planToken: 'tok',
    });
    apply.flush({ batchId: 'b1', changed: 2, failed: [] });
    await settle(harness.fixture);

    const [toast] = TestBed.inject(RnfToasts).toasts();
    expect(toast.options.action?.label).toBe('Undo');
    http.expectOne(isList).flush(page(items));
    await settle(harness.fixture);
    expect(document.body.querySelector('app-bulk-edit-panel')).toBeNull();
  });
});
