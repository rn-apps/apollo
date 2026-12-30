import { Dialog } from '@angular/cdk/dialog';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  provideCommandRegistry,
  provideRnForgeCoreConfig,
} from '@rn-forge/ng/core';
import { provideRnfToasts, RnfToasts } from '@rn-forge/ng-tailwind';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import type { ArtistAnnotationOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import type { StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { ApiUndoAdapter } from '../../domain/dry-run/api-undo-adapter';
import { UNDO_ADAPTER } from '../../domain/dry-run/dry-run-flow';
import { trackEditorProviders } from '../../domain/media-editor/track-editor-providers';
import { FacetPage } from './facet-page';
import { FacetTracksPage } from './facet-tracks-page';
import { FACETS } from './facets';

const BAND = 'Earth, Wind & Fire';

const annotation = (
  over: Partial<ArtistAnnotationOut> = {},
): ArtistAnnotationOut => ({
  exists: true,
  key: 'earth, wind & fire',
  displayName: BAND,
  artistType: 'unknown',
  sortName: null,
  born: '1969',
  died: null,
  country: 'US',
  avatarPath: 'a.png',
  notes: 'Chicago',
  noSplit: false,
  updatedAt: null,
  ...over,
});

const plan = (before: object, after: object) => ({
  planToken: 'p1',
  affected: 1,
  truncated: false,
  refusals: [],
  items: [{ id: 0, path: `Artist: ${BAND}`, before, after }],
});

const live = {
  status: signal<StatusFrame | null>({
    worker: { state: 'running', held: 0 },
    capabilities: { library_mutation: { available: true, reason: null } },
  }),
  lastFrames: signal(new Map()),
};

const path = (r: { url: string }) => decodeURIComponent(r.url.split('?')[0]);
const isList = (r: { method: string; url: string }) =>
  r.method === 'GET' && path(r).endsWith('/v1/facets/albumartist');
const isSummary = (r: { method: string; url: string }) =>
  r.method === 'GET' && path(r).endsWith('/v1/facets/albumartist/summary');
const isAnnotation = (r: { method: string; url: string }) =>
  r.method === 'GET' && path(r).endsWith(`/v1/annotations/artists/${BAND}`);
const isSave = (r: { method: string; url: string }) =>
  r.method === 'POST' && path(r).endsWith(`/v1/annotations/artists/${BAND}`);
const isDelete = (r: { method: string; url: string }) =>
  r.method === 'DELETE' &&
  path(r).endsWith('/v1/annotations/artist/earth, wind & fire');

describe('artists page', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  /** What the annotation and the list answer with. */
  let stored: ArtistAnnotationOut;

  beforeAll(() => {
    HTMLElement.prototype.scrollTo ??= () => undefined;
  });

  const setWidth = (value: number) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value });
    window.dispatchEvent(new Event('resize'));
  };

  beforeEach(async () => {
    localStorage.clear();
    setWidth(1280);
    stored = annotation();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'library/artists',
            component: FacetPage,
            data: { facet: FACETS.artists },
            providers: trackEditorProviders(),
          },
          {
            path: 'library/artists/:value',
            component: FacetTracksPage,
            data: { facet: FACETS.artists },
            providers: trackEditorProviders(),
          },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideCommandRegistry({}),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        provideRnForgeCoreConfig({ appName: 'apollo' }),
        { provide: LiveState, useValue: live },
        { provide: UNDO_ADAPTER, useClass: ApiUndoAdapter },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    el().style.cssText = 'height: 400px; display: block';
  });

  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
    setWidth(1024);
  });

  const el = () => harness.fixture.nativeElement as HTMLElement;
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      harness.fixture.detectChanges();
      await harness.fixture.whenStable();
    }
  };
  const next = async () => {
    await settle();
    await new Promise((r) => setTimeout(r));
    await settle();
  };
  const url = () => TestBed.inject(Router).url;
  const rows = () => [
    ...el().querySelectorAll<HTMLElement>('[role=row][data-row-index]'),
  ];
  const body = () => document.body.textContent ?? '';
  const drawer = () =>
    document.body.querySelector('app-media-editor-panel') as HTMLElement | null;
  const form = () =>
    document.body.querySelector('app-annotation-form') as HTMLElement;
  const button = (label: string) =>
    [...document.body.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === label,
    ) as HTMLButtonElement;
  /** The toast's action; no outlet renders it here. */
  const toastAction = () =>
    TestBed.inject(RnfToasts).toasts()[0]?.options.action?.label;
  const press = async (label: string) => {
    expect(button(label), `button ${label}`).toBeTruthy();
    button(label).click();
    await next();
  };
  const control = <T extends Element = HTMLInputElement>(label: string) =>
    [...form().querySelectorAll('rnf-field')]
      .find((f) => f.querySelector('label')?.textContent?.trim() === label)!
      .querySelector('input, select, textarea') as unknown as T;
  const fill = async (
    target: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
    value: string,
  ) => {
    target.value = value;
    target.dispatchEvent(new Event('input'));
    target.dispatchEvent(new Event('change'));
    await next();
  };

  /** Answers every read that is waiting; the panel loads after a delay. */
  const answer = async () => {
    await settle();
    await new Promise((r) => setTimeout(r, 200));
    await settle();
    for (const req of http.match(isList)) {
      req.flush({
        field: 'albumartist',
        truncated: false,
        total: 1,
        values: [{ value: BAND, count: 7 }],
      });
    }
    for (const req of http.match(isSummary)) {
      req.flush({ trackCount: 7, albumCount: 2, totalLength: 600 });
    }
    for (const req of http.match(isAnnotation)) req.flush(stored);
    await next();
  };

  const visit = async () => {
    await harness.navigateByUrl('/library/artists');
    await next();
    await answer();
  };
  const grid = () =>
    TestbedHarnessEnvironment.harnessForFixture(harness.fixture, GridHarness);
  const open = async () => {
    await visit();
    await (await (await grid()).getRows())[0].doubleClickCell(1);
    await next();
    await answer();
    await answer();
  };
  const expectWrite = async (
    match: (r: { method: string; url: string }) => boolean,
    reply: object,
  ): Promise<TestRequest> => {
    const req = http.expectOne(match);
    req.flush(reply);
    await next();
    return req;
  };

  it('S7.4.2: panel', async () => {
    stored = annotation({ artistType: 'band', noSplit: true });
    await visit();
    await (await (await grid()).getRows())[0].clickCell(1);
    await answer();
    const panel = el().querySelector('app-details-panel')!;
    expect(panel.querySelector('h2')?.textContent?.trim()).toBe(BAND);
    expect(
      [...panel.querySelectorAll('dl > div')].map((d) => [
        d.querySelector('dt')?.textContent?.trim(),
        d.querySelector('dd')?.textContent?.trim(),
      ]),
    ).toEqual([
      ['Tracks', '7'],
      ['Albums', '2'],
      ['Length', expect.any(String)],
      ['Type', 'Band'],
      ['Never split', 'Yes'],
      ['Born', '1969'],
      ['Country', 'US'],
      ['Notes', 'Chicago'],
    ]);
    expect(
      [...panel.querySelectorAll('button')].map((b) => b.textContent?.trim()),
    ).toEqual(['Open', 'Edit']);
    expect(drawer()).toBeNull();
  });

  it('S7.4.2: opens drawer', async () => {
    await open();
    expect(drawer()?.querySelector('h2')?.textContent?.trim()).toBe(BAND);
    expect(
      [...drawer()!.querySelectorAll('[role=tab]')].map((t) =>
        t.textContent?.trim(),
      ),
    ).toEqual(['About']);
    expect(url()).toContain('item=artist');
    expect(button('Clean tags')).toBeUndefined();
    expect(control('Born').value).toBe('1969');
    const close = async () => {
      await press('Close');
      expect(drawer()).toBeNull();
    };
    await close();

    rows()[0].click();
    await settle();
    rows()[0].dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    await next();
    await answer();
    expect(drawer()).not.toBeNull();
    await close();

    await answer();
    await press('Edit');
    await answer();
    expect(drawer()).not.toBeNull();
    await close();

    await press('Open');
    expect(url()).toContain('/library/artists/');
    expect(url()).not.toContain('item=');

    await visit();
    el().querySelector<HTMLAnchorElement>('[data-testid=facet-link]')!.click();
    await next();
    expect(url()).toContain('/library/artists/');

    setWidth(1000);
    await visit();
    await (await (await grid()).getRows())[0].clickCell(1);
    await next();
    expect(url()).toContain('/library/artists/');
    expect(drawer()).toBeNull();
  });

  it('S7.4.2: save', async () => {
    await open();
    const noSplit = () =>
      control<HTMLInputElement>('Never split this artist name');
    expect(noSplit().checked).toBe(false);
    expect(button('Save').disabled).toBe(true);

    await fill(control<HTMLSelectElement>('Type'), 'band');
    expect(noSplit().checked).toBe(true);
    expect(noSplit().disabled).toBe(true);
    await press('Save');
    const fields = {
      artistType: 'band',
      noSplit: true,
      sortName: null,
      born: '1969',
      died: null,
      country: 'US',
      avatarPath: 'a.png',
      notes: 'Chicago',
    };
    const preview = await expectWrite(
      isSave,
      plan(
        { artist_type: 'unknown', no_split: false },
        { artist_type: 'band', no_split: true },
      ),
    );
    expect(preview.request.body).toEqual({ ...fields, dryRun: true });
    expect(body()).toContain('1 annotation will change');

    stored = annotation({ artistType: 'band', noSplit: true });
    await press('Apply');
    const apply = await expectWrite(isSave, { batchId: 'b1' });
    expect(apply.request.body).toEqual({
      ...fields,
      dryRun: false,
      planToken: 'p1',
    });
    await answer();
    expect(toastAction()).toBe('Undo');
    expect(control<HTMLSelectElement>('Type').value).toBe('band');
    expect(button('Save').disabled).toBe(true);
  });

  it('S7.4.2: discard', async () => {
    await open();
    await fill(control<HTMLTextAreaElement>('Notes'), 'Chicago band');
    await press('Close');
    expect(body()).toContain('Discard changes?');
    await press('Keep editing');
    expect(drawer()).not.toBeNull();
  });

  it('S7.4.2: delete', async () => {
    await open();
    await press('Delete annotation');
    const preview = await expectWrite(
      isDelete,
      plan({ born: '1969' }, { born: null }),
    );
    expect(preview.request.urlWithParams).toContain('dryRun=true');
    expect(body()).toContain('1 annotation will change');

    stored = annotation({ exists: false, born: null });
    await press('Apply');
    const apply = await expectWrite(isDelete, { batchId: 'b1' });
    expect(apply.request.urlWithParams).toContain('dryRun=false');
    expect(apply.request.urlWithParams).toContain('planToken=p1');
    await answer();
    expect(toastAction()).toBe('Undo');
    expect(button('Delete annotation')).toBeUndefined();
  });
});
