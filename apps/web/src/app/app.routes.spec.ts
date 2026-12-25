import type { Route } from '@angular/router';
import { appRoutes } from './app.routes';
import { AlbumPage } from './features/albums/album-page';
import { AlbumsPage } from './features/albums/albums-page';
import { JobDetailPage } from './features/jobs/job-detail-page';
import { JobsPage } from './features/jobs/jobs-page';
import { SearchesPage } from './features/library/searches-page';
import { SongsPage } from './features/library/songs-page';
import { SettingsPage } from './features/settings/settings-page';
import { NAV_ITEMS } from './shell/navigation';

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
    'library/artists/:name',
    'library/genres',
    'library/genres/:name',
    'library/composers',
    'library/composers/:name',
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
