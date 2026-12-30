import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import {
  ApplicationInitStatus,
  createEnvironmentInjector,
  EnvironmentInjector,
  signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Route } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  provideCommandRegistry,
  provideRnForgeCoreConfig,
} from '@rn-forge/ng/core';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { appRoutes } from './app.routes';
import { provideApiClient } from './core/api-client';
import { LiveState } from './core/live/live-state';
import { BULK_ADAPTERS } from './domain/bulk-edit/bulk';
import { TrackBulkAdapter } from './domain/bulk-edit/track-bulk-adapter';
import { DETAILS_SOURCES } from './domain/details/details';
import { MediaEditor } from './domain/media-editor/media-editor';
import { MEDIA_ADAPTERS } from './domain/media/media';
import { AlbumPage } from './features/albums/album-page';
import { AlbumsPage } from './features/albums/albums-page';
import { FacetPage } from './features/facets/facet-page';
import { FacetTracksPage } from './features/facets/facet-tracks-page';
import { InboxPage } from './features/inbox/inbox-page';
import { JobDetailPage } from './features/jobs/job-detail-page';
import { JobsPage } from './features/jobs/jobs-page';
import { SearchesPage } from './features/library/searches-page';
import { SongsPage } from './features/library/songs-page';
import { SettingsPage } from './features/settings/settings-page';
import { NAV_ITEMS } from './shell/navigation';
import { PlaceholderPage } from './shell/placeholder-page';

function paths(routes: Route[], base = ''): string[] {
  return routes.flatMap((route) => {
    const full = [base, route.path ?? ''].filter(Boolean).join('/');
    return [full, ...paths(route.children ?? [], full)];
  });
}

it('S2.5.1: every route in the model', () => {
  const hrefs = NAV_ITEMS.map((item) => item.href);
  const pages = paths(appRoutes)
    .filter((path) => path !== '' && path !== '**')
    .filter((path) => !path.split('/').some((part) => part.startsWith(':')))
    .map((path) => `/${path}`);
  for (const page of pages) {
    expect(
      hrefs.some((href) => page === href || page.startsWith(`${href}/`)),
    ).toBe(true);
  }
});

it('S2.5.4: every route loads its page', async () => {
  for (const route of appRoutes) {
    if (route.loadComponent) {
      expect(typeof (await route.loadComponent())).toBe('function');
    }
  }
  const all = appRoutes.map((route) => route.path);
  for (const path of [
    'library',
    'library/artists',
    'library/artists/:value',
    'library/genres',
    'library/genres/:value',
    'library/composers',
    'library/composers/:value',
    'albums',
    'albums/:id',
    'searches',
    'playlists',
    'playlists/:id',
    'errors',
    'inbox',
    'jobs',
    'jobs/:id',
    'history',
    'apple',
    'maintenance',
    'settings',
    'settings/annotations',
  ]) {
    expect(all).toContain(path);
  }
  expect(all[all.length - 1]).toBe('**');
});

it('S12.5.1: lists jobs (route)', async () => {
  const jobs = appRoutes.find((route) => route.path === 'jobs');
  expect(await jobs?.loadComponent?.()).toBe(JobsPage);
});

it('S5.1.2: lists tracks (route)', async () => {
  const library = appRoutes.find((route) => route.path === 'library');
  expect(await library?.loadComponent?.()).toBe(SongsPage);
});

it('S5.3.2: lists albums (route)', async () => {
  const albums = appRoutes.find((route) => route.path === 'albums');
  expect(await albums?.loadComponent?.()).toBe(AlbumsPage);
});

it('S8.1.3: inbox (route)', async () => {
  const inbox = appRoutes.find((route) => route.path === 'inbox');
  expect(await inbox?.loadComponent?.()).toBe(InboxPage);
});

it('S5.3.3: album (route)', async () => {
  const album = appRoutes.find((route) => route.path === 'albums/:id');
  expect(await album?.loadComponent?.()).toBe(AlbumPage);
});

it('S5.2.2: search (route)', async () => {
  const searches = appRoutes.find((route) => route.path === 'searches');
  expect(await searches?.loadComponent?.()).toBe(SearchesPage);
});

it('S12.5.2: detail (route)', async () => {
  const detail = appRoutes.find((route) => route.path === 'jobs/:id');
  expect(await detail?.loadComponent?.()).toBe(JobDetailPage);
});

it('S12.2.3: shows status (route)', async () => {
  const settings = appRoutes.find((route) => route.path === 'settings');
  expect(await settings?.loadComponent?.()).toBe(SettingsPage);
});

it('S5.4.2: facets (route)', async () => {
  HTMLElement.prototype.scrollTo ??= () => undefined;
  TestBed.configureTestingModule({
    providers: [
      provideRouter(appRoutes),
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
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  const next = async () => {
    harness.fixture.detectChanges();
    await new Promise((r) => setTimeout(r));
    harness.fixture.detectChanges();
    await harness.fixture.whenStable();
  };

  await harness.navigateByUrl('/library/composers', FacetPage);
  await next();
  http
    .expectOne((r) => /\/v1\/facets\/composers(\?|$)/.test(r.url))
    .flush({ field: 'composers', truncated: false, values: [] });
  await next();

  await harness.navigateByUrl('/library/composers/Bach', FacetTracksPage);
  await next();
  http
    .expectOne((r) => r.url.includes('/v1/facets/composers/tracks'))
    .flush({ items: [], nextPageToken: null, totalSize: 0 });
  http.expectOne((r) => r.url.includes('/v1/facets/composers/summary'));
  await next();
  http.verify();
});

it('S6.2.3: surfaces', async () => {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideHttpClient(),
      provideHttpClientTesting(),
      ...provideApiClient(),
      provideCommandRegistry({}),
      provideRnfToasts({ closeLabel: 'Dismiss' }),
      {
        provide: LiveState,
        useValue: { status: signal(null), lastFrames: signal(new Map()) },
      },
    ],
  });
  await TestBed.inject(ApplicationInitStatus).donePromise;
  for (const path of ['library', 'albums/:id', 'library/genres/:value']) {
    const route = appRoutes.find((r) => r.path === path);
    const injector = createEnvironmentInjector(
      route?.providers ?? [],
      TestBed.inject(EnvironmentInjector),
    );
    const adapters = injector.get(BULK_ADAPTERS, null);
    expect(adapters?.track, path).toBeInstanceOf(TrackBulkAdapter);
    injector.destroy();
  }
});

it('S4.2.10: search edits', async () => {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideHttpClient(),
      provideHttpClientTesting(),
      ...provideApiClient(),
      provideCommandRegistry({}),
      provideRnfToasts({ closeLabel: 'Dismiss' }),
      {
        provide: LiveState,
        useValue: { status: signal(null), lastFrames: signal(new Map()) },
      },
    ],
  });
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const route = appRoutes.find((r) => r.path === 'searches');
  const injector = createEnvironmentInjector(
    route?.providers ?? [],
    TestBed.inject(EnvironmentInjector),
  );
  const adapters = injector.get(BULK_ADAPTERS, null);
  expect(adapters?.track).toBeInstanceOf(TrackBulkAdapter);
  expect(injector.get(MediaEditor, null)).not.toBeNull();
  injector.destroy();
});

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return p.endsWith('.ts') && !p.endsWith('.spec.ts') ? [p] : [];
  });
}

it('S4.9.2: every track list', async () => {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideHttpClient(),
      provideHttpClientTesting(),
      ...provideApiClient(),
      provideCommandRegistry({}),
      provideRnfToasts({ closeLabel: 'Dismiss' }),
      {
        provide: LiveState,
        useValue: { status: signal(null), lastFrames: signal(new Map()) },
      },
    ],
  });
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const root = join(process.cwd(), 'apps/web/src/app');
  const features = sources(join(root, 'features')).map((f) =>
    readFileSync(f, 'utf8'),
  );
  const matched: string[] = [];
  for (const route of appRoutes) {
    if (!route.loadComponent) continue;
    const page = (await route.loadComponent()) as { name: string };
    const name = page.name.replace(/^_+/, '');
    const declares = new RegExp(`export class ${name}\\b`);
    const source = features.find((text) => declares.test(text));
    if (!source?.includes('<app-workspace')) continue;
    const injector = createEnvironmentInjector(
      route.providers ?? [],
      TestBed.inject(EnvironmentInjector),
    );
    expect(injector.get(MEDIA_ADAPTERS, null), route.path).not.toBeNull();
    expect(injector.get(DETAILS_SOURCES, null), route.path).not.toBeNull();
    injector.destroy();
    matched.push(route.path ?? '');
  }
  expect(matched.length).toBeGreaterThanOrEqual(5);

  const users = sources(root)
    .filter((f) => readFileSync(f, 'utf8').includes('<app-details-panel'))
    .map((f) =>
      f
        .slice(root.length + 1)
        .split('\\')
        .join('/'),
    );
  expect(users).toEqual(['domain/details/list-frame.ts']);
});

it('S2.5.6: flag matches route', async () => {
  for (const item of NAV_ITEMS) {
    const route = appRoutes.find((r) => r.path === item.href.slice(1));
    const page = await route?.loadComponent?.();
    expect(page === PlaceholderPage, item.href).toBe(item.unbuilt === true);
  }
});
